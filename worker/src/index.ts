import { getEnv, getPrisma } from "@dellivery/backend/tms";
import os from "node:os";
import { PostgresJobQueue } from "./jobs/queue.js";
import { jobProcessors, registerDefaultProcessors } from "./processors/index.js";
import { registerTmsProcessors } from "./processors/tmsProcessors.js";
import { WorkerScheduler } from "./schedulers/index.js";

const POLL_INTERVAL_MS = 2_000;

async function main(): Promise<void> {
  const env = getEnv();
  const prisma = getPrisma();
  const queue = new PostgresJobQueue(prisma);
  const scheduler = new WorkerScheduler();
  const workerId = `${os.hostname()}-${process.pid}`;
  let running = true;

  registerDefaultProcessors();
  registerTmsProcessors(prisma);

  const tasks = [
    {
      name: "lease-recovery",
      intervalMs: 30_000,
      run: async () => {
        const recovered = await queue.recoverExpiredLeases();
        if (recovered > 0) {
          process.stdout.write(
            `${JSON.stringify({ timestamp: new Date().toISOString(), level: "warn", service: "dellivery-worker", message: "Recovered expired job leases", recovered })}\n`,
          );
        }
      },
    },
  ];

  // Enable periodic TMS polling/reconciliation only when TMS_API_KEY is configured.
  if (env.TMS_API_KEY) {
    tasks.push(
      {
        name: "tms-open-poll",
        intervalMs: 120_000,
        run: async () => {
          const bucket = Math.floor(Date.now() / 120_000);
          await queue.enqueue({
            jobType: "TMS_OPEN_POLL",
            dedupeKey: `TMS_OPEN_POLL:${bucket}`,
            priority: 60,
          });
        },
      },
      {
        name: "tms-closed-reconcile",
        intervalMs: 600_000,
        run: async () => {
          const bucket = Math.floor(Date.now() / 600_000);
          await queue.enqueue({
            jobType: "TMS_CLOSED_RECONCILE",
            dedupeKey: `TMS_CLOSED_RECONCILE:${bucket}`,
            priority: 80,
          });
        },
      },
      {
        name: "tms-reconcile-unknown",
        intervalMs: 60_000,
        run: async () => {
          const unknowns = await prisma.tmsWriteIntent.findMany({
            where: { status: { in: ["UNKNOWN", "RECONCILING"] } },
            take: 25,
            select: { id: true },
          });
          for (const intent of unknowns) {
            await queue.enqueue({
              jobType: "TMS_RECONCILE_UNKNOWN",
              dedupeKey: `reconcile:${intent.id}:${Math.floor(Date.now() / 60_000)}`,
              payload: { writeIntentId: intent.id },
              priority: 15,
            });
          }
        },
      },
    );
  }

  scheduler.start(tasks);

  const shutdown = async () => {
    running = false;
    scheduler.stop();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  process.stdout.write(
    `${JSON.stringify({ timestamp: new Date().toISOString(), level: "info", service: "dellivery-worker", message: "Worker started", workerId, tmsPollingEnabled: Boolean(env.TMS_API_KEY) })}\n`,
  );

  while (running) {
    try {
      const job = await queue.claimNext(workerId);
      if (!job) {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
        continue;
      }

      const processor = jobProcessors.get(job.jobType);
      if (!processor) {
        await queue.failOrRetry(job, `No processor registered for jobType=${job.jobType}`);
        continue;
      }

      try {
        await processor(job);
        await queue.complete(job.id);
      } catch (err) {
        await queue.failOrRetry(job, err instanceof Error ? err.message : String(err));
      }
    } catch (err) {
      process.stderr.write(
        `${JSON.stringify({ timestamp: new Date().toISOString(), level: "error", service: "dellivery-worker", message: "Worker loop error", error: err instanceof Error ? err.message : String(err) })}\n`,
      );
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  }
}

void main();
