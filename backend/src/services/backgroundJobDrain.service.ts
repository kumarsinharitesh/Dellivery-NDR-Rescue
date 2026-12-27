import { Prisma, type BackgroundJob, type PrismaClient } from "@prisma/client";
import os from "node:os";
import { getEnv } from "../config/env.js";
import { getPrisma } from "../config/prisma.js";
import { getTmsClient } from "../integrations/tms/index.js";
import { getVoiceProvider } from "../integrations/voice/index.js";
import { logger } from "../utils/logger.js";
import { TmsIngestionService } from "./tmsIngestion.service.js";
import { TmsWebhookService } from "./tmsWebhook.service.js";
import { TmsWriteService } from "./tmsWrite.service.js";
import { VoiceCallService } from "./voiceCall.service.js";

export type BackgroundJobHandler = (job: BackgroundJob) => Promise<void>;

export interface DrainJobsOptions {
  maxJobs?: number;
  maxDurationMs?: number;
  workerId?: string;
  onlyJobId?: string;
}

export interface DrainJobsResult {
  claimed: number;
  completed: number;
  failed: number;
  durationMs: number;
}

export interface ScheduledTickResult {
  recoveredLeases: number;
  enqueuedJobs: number;
  drained: DrainJobsResult;
}

/**
 * Detects whether the backend is executing in a stateless serverless runtime
 * (e.g., Vercel Functions) or explicitly configured for bounded inline draining.
 */
export function isServerlessRuntime(): boolean {
  return process.env.VERCEL === "1" || getEnv().SERVERLESS_INLINE_DRAIN;
}

function computeBackoffMs(attempts: number, baseMs = 2_000, capMs = 5 * 60_000): number {
  return Math.round(Math.min(capMs, baseMs * Math.pow(2, Math.max(0, attempts - 1))));
}

async function claimNextJob(
  prisma: PrismaClient,
  workerId: string,
  leaseMs = 55_000,
  onlyJobId?: string,
): Promise<BackgroundJob | null> {
  const leaseExpiresAt = new Date(Date.now() + leaseMs);
  const claimed = onlyJobId
    ? await prisma.$queryRaw<Array<{ id: string }>>`
        WITH next_job AS (
          SELECT id
          FROM background_jobs
          WHERE id = ${onlyJobId}::uuid
            AND status = 'PENDING'
            AND run_at <= NOW()
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE background_jobs bj
        SET status = 'LOCKED',
            locked_by = ${workerId},
            locked_at = NOW(),
            lease_expires_at = ${leaseExpiresAt},
            attempts = bj.attempts + 1,
            updated_at = NOW()
        FROM next_job
        WHERE bj.id = next_job.id
        RETURNING bj.id;
      `
    : await prisma.$queryRaw<Array<{ id: string }>>`
        WITH next_job AS (
          SELECT id
          FROM background_jobs
          WHERE status = 'PENDING'
            AND run_at <= NOW()
          ORDER BY priority ASC, run_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE background_jobs bj
        SET status = 'LOCKED',
            locked_by = ${workerId},
            locked_at = NOW(),
            lease_expires_at = ${leaseExpiresAt},
            attempts = bj.attempts + 1,
            updated_at = NOW()
        FROM next_job
        WHERE bj.id = next_job.id
        RETURNING bj.id;
      `;

  const first = claimed[0];
  if (!first) return null;
  return prisma.backgroundJob.findUnique({ where: { id: first.id } });
}

export async function recoverExpiredJobLeases(prisma: PrismaClient = getPrisma()): Promise<number> {
  const result = await prisma.$executeRaw`
    UPDATE background_jobs
    SET status = CASE WHEN attempts >= max_attempts THEN 'DEAD_LETTER'::"BackgroundJobStatus" ELSE 'PENDING'::"BackgroundJobStatus" END,
        locked_by = NULL,
        locked_at = NULL,
        lease_expires_at = NULL,
        last_error = COALESCE(last_error, 'Lease expired; recovered after worker interruption'),
        run_at = NOW(),
        updated_at = NOW()
    WHERE status = 'LOCKED'
      AND lease_expires_at IS NOT NULL
      AND lease_expires_at < NOW();
  `;
  return Number(result);
}

async function completeJob(prisma: PrismaClient, jobId: string): Promise<void> {
  await prisma.backgroundJob.update({
    where: { id: jobId },
    data: {
      status: "COMPLETED",
      completedAt: new Date(),
      lockedBy: null,
      lockedAt: null,
      leaseExpiresAt: null,
    },
  });
}

async function failOrRetryJob(
  prisma: PrismaClient,
  job: BackgroundJob,
  errorMessage: string,
): Promise<void> {
  const exhausted = job.attempts >= job.maxAttempts;
  await prisma.backgroundJob.update({
    where: { id: job.id },
    data: exhausted
      ? {
          status: "DEAD_LETTER",
          lastError: errorMessage.slice(0, 1000),
          lockedBy: null,
          lockedAt: null,
          leaseExpiresAt: null,
        }
      : {
          status: "PENDING",
          runAt: new Date(Date.now() + computeBackoffMs(job.attempts)),
          lastError: errorMessage.slice(0, 1000),
          lockedBy: null,
          lockedAt: null,
          leaseExpiresAt: null,
        },
  });
}

/**
 * Builds the canonical job processor map reusing existing Phase 2–4 services.
 * Mirrors `worker/src/processors/tmsProcessors.ts` without introducing Redis or fake handlers.
 */
export function buildBackgroundJobHandlers(
  prisma: PrismaClient = getPrisma(),
): Map<string, BackgroundJobHandler> {
  const client = getTmsClient();
  const ingestion = new TmsIngestionService(prisma, client);
  const writes = new TmsWriteService(prisma, client);
  const webhooks = new TmsWebhookService(prisma, client, ingestion);

  const handlers = new Map<string, BackgroundJobHandler>();

  handlers.set("TMS_INITIAL_SYNC", async () => {
    await ingestion.syncNdrFeed("open", {
      syncScope: "initial_open",
      perPage: 50,
      maxPages: 10,
      resumeFromCursor: true,
    });
    await ingestion.syncNdrFeed("closed", {
      syncScope: "initial_closed",
      perPage: 50,
      maxPages: 10,
      resumeFromCursor: true,
    });
  });

  handlers.set("TMS_OPEN_POLL", async () => {
    await ingestion.syncNdrFeed("open", {
      syncScope: "open_poll",
      perPage: 50,
      maxPages: 6,
      resumeFromCursor: false,
    });
  });

  handlers.set("TMS_CLOSED_RECONCILE", async () => {
    await ingestion.syncNdrFeed("closed", {
      syncScope: "closed_reconcile",
      perPage: 50,
      maxPages: 6,
      resumeFromCursor: true,
    });
  });

  handlers.set("TMS_WEBHOOK_PROCESS", async (job) => {
    const payload = job.payloadJson as { webhookEventId?: string };
    if (!payload.webhookEventId) {
      throw new Error("Missing webhookEventId in TMS_WEBHOOK_PROCESS job payload");
    }
    await webhooks.processStoredWebhook(payload.webhookEventId, job.id);
  });

  handlers.set("TMS_WRITE_EXECUTE", async (job) => {
    const payload = job.payloadJson as { writeIntentId?: string };
    if (!payload.writeIntentId) {
      throw new Error("Missing writeIntentId in TMS_WRITE_EXECUTE job payload");
    }
    await writes.executeIntent(payload.writeIntentId, job.id);
  });

  handlers.set("TMS_RECONCILE_UNKNOWN", async (job) => {
    const payload = job.payloadJson as { writeIntentId?: string };
    if (!payload.writeIntentId) {
      throw new Error("Missing writeIntentId in TMS_RECONCILE_UNKNOWN job payload");
    }
    await writes.reconcileUnknownIntent(payload.writeIntentId, job.id);
  });

  handlers.set("TMS_SHIPMENT_STATUS_SYNC", async (job) => {
    const payload = job.payloadJson as { awb?: string };
    if (!payload.awb) {
      throw new Error("Missing awb in TMS_SHIPMENT_STATUS_SYNC job payload");
    }
    await ingestion.syncShipmentStatus(payload.awb, job.id);
  });

  handlers.set("CONVERSATION_REMINDER", async (job) => {
    const payload = job.payloadJson as { conversationId?: string };
    if (!payload.conversationId) {
      throw new Error("Missing conversationId in CONVERSATION_REMINDER job payload");
    }
    const conv = await prisma.conversation.findUnique({
      where: { id: payload.conversationId },
      include: { ndrEvent: { include: { shipment: true } } },
    });
    if (!conv) return;
    if (conv.reminderCount >= 1 || conv.controlMode === "HUMAN") return;
    if (["RESOLVED", "CLOSED", "OPTED_OUT", "NEEDS_HUMAN"].includes(conv.state)) return;

    const optedOut = await prisma.optOut.findUnique({
      where: {
        tenantKey_phoneHash: {
          tenantKey: conv.ndrEvent.shipment.tenantKey,
          phoneHash: conv.ndrEvent.shipment.customerPhoneHash,
        },
      },
    });
    if (optedOut) return;

    await prisma.conversation.update({
      where: { id: conv.id },
      data: { reminderCount: 1, reminderSentAt: new Date() },
    });
    await prisma.conversationOutcome.upsert({
      where: { conversationId: conv.id },
      update: {},
      create: {
        conversationId: conv.id,
        action: "NO_REPLY",
        reasonSummary: "Single reminder triggered; awaiting reply or ops escalation",
      },
    });
  });

  handlers.set("VOICE_REMINDER", async (job) => {
    const payload = job.payloadJson as { conversationId?: string };
    if (!payload.conversationId) {
      throw new Error("Missing conversationId in VOICE_REMINDER job payload");
    }
    const voiceService = new VoiceCallService(prisma, getVoiceProvider());
    await voiceService.dispatchVoiceReminder({
      conversationId: payload.conversationId,
      correlationId: job.id,
    });
  });

  return handlers;
}

/**
 * Bounded durable job drain suitable for both Vercel Cron invocations
 * and inline best-effort drain right after webhook/ops persistence.
 * Uses PostgreSQL `FOR UPDATE SKIP LOCKED` with lease recovery — never drops failed jobs.
 */
export async function drainPendingJobs(
  options: DrainJobsOptions = {},
  prisma: PrismaClient = getPrisma(),
): Promise<DrainJobsResult> {
  const maxJobs = options.maxJobs ?? 5;
  const maxDurationMs = options.maxDurationMs ?? 20_000;
  const workerId = options.workerId ?? `serverless-${os.hostname()}-${process.pid}`;
  const startedAt = Date.now();

  const handlers = buildBackgroundJobHandlers(prisma);
  let claimed = 0;
  let completed = 0;
  let failed = 0;

  while (claimed < maxJobs && Date.now() - startedAt < maxDurationMs) {
    const job = await claimNextJob(prisma, workerId, 55_000, options.onlyJobId);
    if (!job) break;
    claimed += 1;

    const handler = handlers.get(job.jobType);
    if (!handler) {
      await failOrRetryJob(prisma, job, `No processor registered for jobType=${job.jobType}`);
      failed += 1;
      continue;
    }

    try {
      await handler(job);
      await completeJob(prisma, job.id);
      completed += 1;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await failOrRetryJob(prisma, job, message);
      failed += 1;
      logger.warn("Serverless background job failed; scheduled retry or dead-letter", {
        jobId: job.id,
        jobType: job.jobType,
        attempts: job.attempts,
        error: message.slice(0, 200),
      });
    }

    if (options.onlyJobId) break;
  }

  return {
    claimed,
    completed,
    failed,
    durationMs: Date.now() - startedAt,
  };
}

/**
 * Runs one scheduled maintenance tick (intended for Vercel Cron `/api/v1/internal/cron/worker`).
 * 1. Recovers expired job leases.
 * 2. Enqueues periodic TMS open/closed/unknown reconciliation jobs when `TMS_API_KEY` is configured.
 * 3. Drains up to `maxJobs` due jobs within `maxDurationMs`.
 */
export async function runScheduledMaintenanceTick(
  options: { maxJobs?: number; maxDurationMs?: number; prisma?: PrismaClient } = {},
): Promise<ScheduledTickResult> {
  const prisma = options.prisma ?? getPrisma();
  const env = getEnv();

  const recoveredLeases = await recoverExpiredJobLeases(prisma);
  let enqueuedJobs = 0;

  if (env.TMS_API_KEY) {
    const openBucket = Math.floor(Date.now() / 120_000);
    await prisma.backgroundJob.upsert({
      where: { dedupeKey: `TMS_OPEN_POLL:${openBucket}` },
      update: {},
      create: {
        jobType: "TMS_OPEN_POLL",
        dedupeKey: `TMS_OPEN_POLL:${openBucket}`,
        priority: 60,
        payloadJson: {} as Prisma.InputJsonValue,
      },
    });
    enqueuedJobs += 1;

    const closedBucket = Math.floor(Date.now() / 600_000);
    await prisma.backgroundJob.upsert({
      where: { dedupeKey: `TMS_CLOSED_RECONCILE:${closedBucket}` },
      update: {},
      create: {
        jobType: "TMS_CLOSED_RECONCILE",
        dedupeKey: `TMS_CLOSED_RECONCILE:${closedBucket}`,
        priority: 80,
        payloadJson: {} as Prisma.InputJsonValue,
      },
    });
    enqueuedJobs += 1;

    const unknowns = await prisma.tmsWriteIntent.findMany({
      where: { status: { in: ["UNKNOWN", "RECONCILING"] } },
      take: 10,
      select: { id: true },
    });
    for (const intent of unknowns) {
      await prisma.backgroundJob.upsert({
        where: { dedupeKey: `reconcile:${intent.id}:${Math.floor(Date.now() / 60_000)}` },
        update: {},
        create: {
          jobType: "TMS_RECONCILE_UNKNOWN",
          dedupeKey: `reconcile:${intent.id}:${Math.floor(Date.now() / 60_000)}`,
          payloadJson: { writeIntentId: intent.id } as Prisma.InputJsonValue,
          priority: 15,
        },
      });
      enqueuedJobs += 1;
    }
  }

  const drained = await drainPendingJobs(
    {
      maxJobs: options.maxJobs ?? 10,
      maxDurationMs: options.maxDurationMs ?? 35_000,
      workerId: `cron-${os.hostname()}-${process.pid}`,
    },
    prisma,
  );

  return { recoveredLeases, enqueuedJobs, drained };
}
