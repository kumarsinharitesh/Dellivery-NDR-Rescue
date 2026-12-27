import { Prisma, type BackgroundJob, type PrismaClient } from "@prisma/client";

export interface EnqueueJobInput {
  jobType: string;
  dedupeKey: string;
  payload?: Record<string, unknown>;
  shipmentId?: string;
  ndrEventId?: string;
  priority?: number;
  runAt?: Date;
  maxAttempts?: number;
}

export function computeBackoffMs(attempts: number, baseMs = 2_000, capMs = 5 * 60_000): number {
  const exp = Math.min(capMs, baseMs * Math.pow(2, Math.max(0, attempts - 1)));
  return Math.round(exp);
}

export class PostgresJobQueue {
  constructor(private readonly prisma: PrismaClient) {}

  async enqueue(input: EnqueueJobInput): Promise<BackgroundJob> {
    return this.prisma.backgroundJob.upsert({
      where: { dedupeKey: input.dedupeKey },
      update: {},
      create: {
        jobType: input.jobType,
        dedupeKey: input.dedupeKey,
        payloadJson: (input.payload ?? {}) as Prisma.InputJsonValue,
        shipmentId: input.shipmentId,
        ndrEventId: input.ndrEventId,
        priority: input.priority ?? 100,
        runAt: input.runAt ?? new Date(),
        maxAttempts: input.maxAttempts ?? 5,
      },
    });
  }

  /**
   * Atomically claims the next due job using PostgreSQL FOR UPDATE SKIP LOCKED
   * with a bounded lease so crashed workers cannot leave jobs permanently locked.
   */
  async claimNext(workerId: string, leaseMs = 60_000): Promise<BackgroundJob | null> {
    const leaseExpiresAt = new Date(Date.now() + leaseMs);
    const claimed = await this.prisma.$queryRaw<Array<{ id: string }>>`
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
    if (!first) {
      return null;
    }

    return this.prisma.backgroundJob.findUnique({ where: { id: first.id } });
  }

  /**
   * Releases jobs whose worker lease expired (e.g., crash / SIGKILL) back to PENDING,
   * or moves them to DEAD_LETTER if max attempts are exhausted.
   */
  async recoverExpiredLeases(): Promise<number> {
    const result = await this.prisma.$executeRaw`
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

  async complete(jobId: string): Promise<void> {
    await this.prisma.backgroundJob.update({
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

  async failOrRetry(job: BackgroundJob, errorMessage: string): Promise<void> {
    const exhausted = job.attempts >= job.maxAttempts;
    await this.prisma.backgroundJob.update({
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
}
