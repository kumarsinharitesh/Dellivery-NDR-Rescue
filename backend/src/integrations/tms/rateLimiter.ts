import type { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";

export interface TmsRateLimiterMetrics {
  apiKeyHashPrefix: string;
  requestCount: number;
  totalRequests: number;
  totalWaitMs: number;
  total429s: number;
  totalRetries: number;
  nextAllowedAt: string;
  blockedUntil: string | null;
}

export function hashApiKeyIdentifier(apiKey: string): string {
  // Never store plaintext API keys in rate-limit tables or logs.
  return crypto.createHash("sha256").update(`tms-rl:${apiKey}`, "utf8").digest("hex");
}

export interface RateLimiterPort {
  acquireSlot(): Promise<{ waitedMs: number }>;
  register429(retryAfterMs: number): Promise<void>;
  recordRetry(): Promise<void>;
  getMetrics(): Promise<TmsRateLimiterMetrics>;
}

/**
 * Distributed smooth-paced rate limiter shared across backend and worker processes
 * using PostgreSQL row-level locking (`SELECT ... FOR UPDATE`).
 */
export class PostgresTmsRateLimiter implements RateLimiterPort {
  private readonly apiKeyHash: string;
  private readonly minIntervalMs: number;
  private readonly maxPerMinute: number;

  constructor(
    private readonly prisma: PrismaClient,
    apiKey: string,
    maxPerMinute = 24,
  ) {
    this.apiKeyHash = hashApiKeyIdentifier(apiKey);
    this.maxPerMinute = Math.max(1, Math.min(29, maxPerMinute));
    this.minIntervalMs = Math.ceil(60_000 / this.maxPerMinute);
  }

  async acquireSlot(): Promise<{ waitedMs: number }> {
    const startWait = Date.now();
    let totalSlept = 0;

    for (let guard = 0; guard < 120; guard += 1) {
      const decision = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          INSERT INTO tms_rate_limit_buckets (api_key_hash, window_start, request_count, next_allowed_at, updated_at)
          VALUES (${this.apiKeyHash}, NOW(), 0, NOW(), NOW())
          ON CONFLICT (api_key_hash) DO NOTHING;
        `;

        const rows = await tx.$queryRaw<
          Array<{
            window_start: Date;
            request_count: number;
            next_allowed_at: Date;
            blocked_until: Date | null;
          }>
        >`
          SELECT window_start, request_count, next_allowed_at, blocked_until
          FROM tms_rate_limit_buckets
          WHERE api_key_hash = ${this.apiKeyHash}
          FOR UPDATE;
        `;

        const bucket = rows[0]!;
        const now = new Date();
        const nowMs = now.getTime();

        const windowExpired = nowMs - bucket.window_start.getTime() >= 60_000;
        const effectiveWindowStart = windowExpired ? now : bucket.window_start;
        const effectiveCount = windowExpired ? 0 : bucket.request_count;

        const blockedUntilMs = bucket.blocked_until ? bucket.blocked_until.getTime() : 0;
        const nextAllowedMs = bucket.next_allowed_at.getTime();
        const windowResetMs = effectiveWindowStart.getTime() + 60_000;

        let waitUntilMs = Math.max(nowMs, nextAllowedMs, blockedUntilMs);
        if (effectiveCount >= this.maxPerMinute) {
          waitUntilMs = Math.max(waitUntilMs, windowResetMs);
        }

        if (waitUntilMs > nowMs) {
          const waitMs = Math.min(waitUntilMs - nowMs, 30_000);
          return { granted: false, waitMs };
        }

        const nextSlot = new Date(nowMs + this.minIntervalMs);
        await tx.$executeRaw`
          UPDATE tms_rate_limit_buckets
          SET window_start = ${effectiveWindowStart},
              request_count = ${effectiveCount + 1},
              next_allowed_at = ${nextSlot},
              blocked_until = CASE WHEN blocked_until IS NOT NULL AND blocked_until <= ${now} THEN NULL ELSE blocked_until END,
              total_requests = total_requests + 1,
              updated_at = NOW()
          WHERE api_key_hash = ${this.apiKeyHash};
        `;
        return { granted: true, waitMs: 0 };
      });

      if (decision.granted) {
        const waitedMs = Date.now() - startWait;
        if (totalSlept > 0) {
          await this.prisma.$executeRaw`
            UPDATE tms_rate_limit_buckets
            SET total_wait_ms = total_wait_ms + ${BigInt(totalSlept)},
                updated_at = NOW()
            WHERE api_key_hash = ${this.apiKeyHash};
          `;
        }
        return { waitedMs };
      }

      totalSlept += decision.waitMs;
      await new Promise((resolve) => setTimeout(resolve, decision.waitMs));
    }

    throw new Error("Timed out waiting for shared TMS rate-limiter slot");
  }

  async register429(retryAfterMs: number): Promise<void> {
    const safeDelay = Math.max(1_000, Math.min(retryAfterMs, 120_000));
    const blockedUntil = new Date(Date.now() + safeDelay);
    await this.prisma.$executeRaw`
      INSERT INTO tms_rate_limit_buckets (api_key_hash, blocked_until, total_429s, next_allowed_at, updated_at)
      VALUES (${this.apiKeyHash}, ${blockedUntil}, 1, ${blockedUntil}, NOW())
      ON CONFLICT (api_key_hash) DO UPDATE
      SET blocked_until = GREATEST(COALESCE(tms_rate_limit_buckets.blocked_until, ${blockedUntil}), ${blockedUntil}),
          next_allowed_at = GREATEST(tms_rate_limit_buckets.next_allowed_at, ${blockedUntil}),
          total_429s = tms_rate_limit_buckets.total_429s + 1,
          updated_at = NOW();
    `;
  }

  async recordRetry(): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO tms_rate_limit_buckets (api_key_hash, total_retries, updated_at)
      VALUES (${this.apiKeyHash}, 1, NOW())
      ON CONFLICT (api_key_hash) DO UPDATE
      SET total_retries = tms_rate_limit_buckets.total_retries + 1,
          updated_at = NOW();
    `;
  }

  async getMetrics(): Promise<TmsRateLimiterMetrics> {
    const row = await this.prisma.tmsRateLimitBucket.findUnique({
      where: { apiKeyHash: this.apiKeyHash },
    });
    if (!row) {
      return {
        apiKeyHashPrefix: this.apiKeyHash.slice(0, 12),
        requestCount: 0,
        totalRequests: 0,
        totalWaitMs: 0,
        total429s: 0,
        totalRetries: 0,
        nextAllowedAt: new Date().toISOString(),
        blockedUntil: null,
      };
    }
    return {
      apiKeyHashPrefix: row.apiKeyHash.slice(0, 12),
      requestCount: row.requestCount,
      totalRequests: row.totalRequests,
      totalWaitMs: Number(row.totalWaitMs),
      total429s: row.total429s,
      totalRetries: row.totalRetries,
      nextAllowedAt: row.nextAllowedAt.toISOString(),
      blockedUntil: row.blockedUntil?.toISOString() ?? null,
    };
  }
}
