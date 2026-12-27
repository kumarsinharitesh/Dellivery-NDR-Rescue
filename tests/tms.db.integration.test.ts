import { PrismaClient } from "@prisma/client";
import { v4 as uuidv4 } from "uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TmsClient } from "../backend/src/integrations/tms/client.js";
import { PostgresTmsRateLimiter } from "../backend/src/integrations/tms/rateLimiter.js";
import { OptOutService } from "../backend/src/services/optOut.service.js";
import { TmsIngestionService } from "../backend/src/services/tmsIngestion.service.js";
import { TmsWebhookService } from "../backend/src/services/tmsWebhook.service.js";
import { TmsWriteService } from "../backend/src/services/tmsWrite.service.js";
import { ConflictError } from "../backend/src/utils/errors.js";
import { PostgresJobQueue } from "../worker/src/jobs/queue.js";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Phase 2 TMS PostgreSQL Integration Tests", () => {
  const prisma = new PrismaClient();
  const runTag = uuidv4().slice(0, 8);
  const createdAwbs: string[] = [];
  const createdNdrIds: string[] = [];
  const createdEventKeys: string[] = [];

  beforeAll(async () => {
    await prisma.$queryRaw`SELECT 1`;
  });

  afterAll(async () => {
    if (createdEventKeys.length > 0) {
      await prisma.tmsWebhookEvent.deleteMany({ where: { eventKey: { in: createdEventKeys } } });
      await prisma.backgroundJob.deleteMany({
        where: { dedupeKey: { in: createdEventKeys.map((k) => `webhook:${k}`) } },
      });
    }
    if (createdAwbs.length > 0) {
      const shipments = await prisma.shipment.findMany({
        where: { awb: { in: createdAwbs } },
        select: { id: true, customerPhoneHash: true },
      });
      const phoneHashes = shipments.map((s) => s.customerPhoneHash);
      await prisma.optOut.deleteMany({ where: { phoneHash: { in: phoneHashes } } });
      await prisma.shipment.deleteMany({ where: { awb: { in: createdAwbs } } });
    }
    await prisma.backgroundJob.deleteMany({ where: { dedupeKey: { contains: runTag } } });
    await prisma.tmsSyncCursor.deleteMany({ where: { syncScope: { contains: runTag } } });
    await prisma.tmsRateLimitBucket.deleteMany({});
    await prisma.$disconnect();
  });

  function makeNdrItem(suffix: string, phone = "9876500111") {
    const awb = `AWBINT${runTag}${suffix}`;
    const ndrId = `NDRINT${runTag}${suffix}`;
    createdAwbs.push(awb);
    createdNdrIds.push(ndrId);
    return {
      ndr_id: ndrId,
      awb,
      brand: "Wakefit",
      reason_code: "CUSTOMER_NOT_REACHABLE" as const,
      courier_remark: "Phone switched off",
      attempt_no: 1,
      attempted_at: new Date().toISOString(),
      payment_mode: "COD" as const,
      cod_amount: 499,
      customer: { name: "Synthetic Test", phone, preferred_language: "en" },
      address: { line1: "Flat 101 Synthetic", city: "Mumbai", pincode: "400013" },
      items: [{ sku: "SKU1", name: "Pillow", qty: 1 }],
    };
  }

  function validFutureDate(): string {
    const d = new Date(Date.now() + 5.5 * 3600 * 1000);
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }

  it("enforces shared PostgreSQL rate-limit spacing and 429 block tracking", async () => {
    const limiter = new PostgresTmsRateLimiter(prisma, `test-rl-${runTag}`, 29);
    await limiter.acquireSlot();
    await limiter.register429(1200);
    const metrics = await limiter.getMetrics();
    expect(metrics.totalRequests).toBe(1);
    expect(metrics.total429s).toBe(1);
    expect(metrics.blockedUntil).not.toBeNull();
    expect(metrics.apiKeyHashPrefix).not.toContain(`test-rl-${runTag}`);
  });

  it("deduplicates repeated webhooks and repeated poll results without duplicating timelines", async () => {
    const item = makeNdrItem("DEDUPE", `98765${String(Math.floor(Math.random() * 89999) + 10000)}`);
    const mockClient = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "mock",
      rateLimiter: new PostgresTmsRateLimiter(prisma, `rl-dedupe-${runTag}`, 29),
      fetchFn: vi.fn<typeof fetch>(),
    });
    const ingestion = new TmsIngestionService(prisma, mockClient);
    const webhooks = new TmsWebhookService(prisma, mockClient, ingestion);

    const first = await webhooks.acceptWebhook({
      event: "ndr.created",
      event_id: `ev-${runTag}-1`,
      data: item,
    });
    createdEventKeys.push(first.eventKey);
    const second = await webhooks.acceptWebhook({
      event: "ndr.created",
      event_id: `ev-${runTag}-1`,
      data: item,
    });
    expect(first.duplicate).toBe(false);
    expect(second.duplicate).toBe(true);

    await webhooks.processStoredWebhook(first.webhookEventId);
    // Duplicate poll of same NDR
    const pollRes = await ingestion.ingestNdrItem(item, "POLL");
    expect(pollRes.created).toBe(false);

    const ndrCount = await prisma.ndrEvent.count({ where: { ndrId: item.ndr_id } });
    expect(ndrCount).toBe(1);
    const timelineImportedCount = await prisma.timelineEvent.count({
      where: { dedupeKey: `ndr-imported:${item.ndr_id}` },
    });
    expect(timelineImportedCount).toBe(1);
  });

  it("persists pagination cursor on failure and recovers on retry", async () => {
    const item1 = makeNdrItem("PG1", `98764${String(Math.floor(Math.random() * 89999) + 10000)}`);
    const item2 = makeNdrItem("PG2", `98763${String(Math.floor(Math.random() * 89999) + 10000)}`);

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ data: [item1], page: 1, per_page: 1, total: 2, next_page: 2 }))
      .mockResolvedValueOnce(jsonResponse({ error: "boom" }, 500))
      .mockResolvedValueOnce(jsonResponse({ data: [item2], page: 2, per_page: 1, total: 2, next_page: null }));

    const client = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "mock",
      maxRetries: 0,
      rateLimiter: new PostgresTmsRateLimiter(prisma, `rl-pg-${runTag}`, 29),
      fetchFn: fetchMock,
      sleepFn: async () => {},
    });
    const ingestion = new TmsIngestionService(prisma, client);
    const scope = `test_sync_${runTag}`;

    await expect(
      ingestion.syncNdrFeed("open", { syncScope: scope, perPage: 1 }),
    ).rejects.toThrow();

    const afterFail = await prisma.tmsSyncCursor.findUnique({
      where: { tenantKey_syncScope: { tenantKey: "default", syncScope: scope } },
    });
    expect(afterFail?.status).toBe("FAILED");
    expect(afterFail?.nextPage).toBe(2);

    const resumed = await ingestion.syncNdrFeed("open", {
      syncScope: scope,
      perPage: 1,
      resumeFromCursor: true,
    });
    expect(resumed.complete).toBe(true);
    expect(resumed.created).toBe(1);
  });

  it("prevents duplicate logical operations, rejects fingerprint mismatches, and blocks concurrent active reschedules", async () => {
    const item = makeNdrItem("IDEM", `98762${String(Math.floor(Math.random() * 89999) + 10000)}`);
    const mockClient = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "mock",
      rateLimiter: new PostgresTmsRateLimiter(prisma, `rl-idem-${runTag}`, 29),
      fetchFn: vi.fn<typeof fetch>(),
    });
    const ingestion = new TmsIngestionService(prisma, mockClient);
    const { shipmentId, ndrEventId } = await ingestion.ingestNdrItem(item, "POLL");
    const writes = new TmsWriteService(prisma, mockClient);
    const date = validFutureDate();

    const first = await writes.createOrGetIntent({
      shipmentId,
      ndrEventId,
      actionType: "REATTEMPT",
      logicalOperationKey: `reattempt:${item.awb}:op1`,
      payload: { date, slot: "morning", note: "confirmed" },
    });
    const replay = await writes.createOrGetIntent({
      shipmentId,
      ndrEventId,
      actionType: "REATTEMPT",
      logicalOperationKey: `reattempt:${item.awb}:op1`,
      payload: { date, slot: "morning", note: "confirmed" },
    });
    expect(replay.reused).toBe(true);
    expect(replay.intent.idempotencyKey).toBe(first.intent.idempotencyKey);

    // Payload mismatch for same logical key
    await expect(
      writes.createOrGetIntent({
        shipmentId,
        ndrEventId,
        actionType: "REATTEMPT",
        logicalOperationKey: `reattempt:${item.awb}:op1`,
        payload: { date, slot: "evening", note: "changed" },
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Different logical key while active REATTEMPT exists -> blocked by uq_active_reschedule_per_shipment
    await expect(
      writes.createOrGetIntent({
        shipmentId,
        ndrEventId,
        actionType: "REATTEMPT",
        logicalOperationKey: `reattempt:${item.awb}:op2`,
        payload: { date, slot: "afternoon", note: "second" },
      }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it("reconciles lost write responses (UNKNOWN → RECONCILING → SUCCEEDED) with original idempotency key", async () => {
    const item = makeNdrItem("LOST", `98761${String(Math.floor(Math.random() * 89999) + 10000)}`);
    const date = validFutureDate();
    const fetchMock = vi
      .fn<typeof fetch>()
      // 1) POST succeeds remotely but connection drops locally
      .mockRejectedValueOnce(Object.assign(new Error("socket hang up"), { name: "AbortError" }))
      // 2) Reconciliation GET confirms REATTEMPT_SCHEDULED landed remotely
      .mockResolvedValueOnce(
        jsonResponse({
          awb: item.awb,
          brand: item.brand,
          status: "REATTEMPT_SCHEDULED",
          payment_mode: "COD",
          cod_amount: item.cod_amount,
          address: item.address,
          next_attempt: { date, slot: "morning" },
          opted_out: false,
          timeline: [{ at: new Date().toISOString(), event: "REATTEMPT_SCHEDULED", detail: date }],
        }),
      );

    const client = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "mock",
      rateLimiter: new PostgresTmsRateLimiter(prisma, `rl-lost-${runTag}`, 29),
      fetchFn: fetchMock,
      sleepFn: async () => {},
    });
    const ingestion = new TmsIngestionService(prisma, client);
    const { shipmentId, ndrEventId } = await ingestion.ingestNdrItem(item, "POLL");
    const writes = new TmsWriteService(prisma, client);

    const { intent } = await writes.createOrGetIntent({
      shipmentId,
      ndrEventId,
      actionType: "REATTEMPT",
      logicalOperationKey: `reattempt:${item.awb}:lost`,
      payload: { date, slot: "morning", note: "lost resp test" },
    });

    const afterWrite = await writes.executeIntent(intent.id);
    expect(afterWrite.status).toBe("UNKNOWN");
    expect(afterWrite.idempotencyKey).toBe(intent.idempotencyKey);

    const afterReconcile = await writes.reconcileUnknownIntent(intent.id);
    expect(afterReconcile.status).toBe("SUCCEEDED");
    expect(afterReconcile.idempotencyKey).toBe(intent.idempotencyKey);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("handles opt-out while reminders & voice jobs are queued and keeps local suppression on TMS failure", async () => {
    const uniquePhone = `98760${String(Math.floor(Math.random() * 89999) + 10000)}`;
    const item = makeNdrItem("OPTOUT", uniquePhone);
    const failingClient = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "mock",
      maxRetries: 0,
      rateLimiter: new PostgresTmsRateLimiter(prisma, `rl-opt-${runTag}`, 29),
      fetchFn: vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ error: "down" }, 500)),
      sleepFn: async () => {},
    });
    const ingestion = new TmsIngestionService(prisma, failingClient);
    const { shipmentId, ndrEventId } = await ingestion.ingestNdrItem(item, "POLL");
    const queue = new PostgresJobQueue(prisma);

    await queue.enqueue({
      jobType: "REMINDER_CHECK",
      dedupeKey: `rem:${runTag}`,
      shipmentId,
      ndrEventId,
    });
    await prisma.voiceCall.create({
      data: { shipmentId, ndrEventId, status: "QUEUED", provider: "mock" },
    });

    const optOuts = new OptOutService(prisma, new TmsWriteService(prisma, failingClient));
    const res = await optOuts.recordStopOptOut({ shipmentId, ndrEventId });
    expect(res.cancelledJobs).toBe(1);
    expect(res.cancelledVoiceCalls).toBe(1);

    const optOutRow = await prisma.optOut.findUnique({ where: { id: res.optOutId } });
    expect(optOutRow).not.toBeNull();
    expect(optOutRow?.tmsSyncState).toBe("FAILED");

    // Subsequent NDR for the SAME phone must be suppressed automatically!
    const laterItem = makeNdrItem("OPTOUT2", uniquePhone);
    const laterIngest = await ingestion.ingestNdrItem(laterItem, "POLL");
    expect(laterIngest.optedOut).toBe(true);
  });

  it("recovers expired worker leases after simulated crash", async () => {
    const queue = new PostgresJobQueue(prisma);
    const job = await queue.enqueue({
      jobType: "TMS_OPEN_POLL",
      dedupeKey: `lease-test:${runTag}`,
      priority: 1,
    });

    // Claim with immediate expiry (negative lease simulating crashed worker)
    await prisma.backgroundJob.update({
      where: { id: job.id },
      data: {
        status: "LOCKED",
        lockedBy: "dead-worker",
        lockedAt: new Date(Date.now() - 120_000),
        leaseExpiresAt: new Date(Date.now() - 60_000),
        attempts: 1,
      },
    });

    const recovered = await queue.recoverExpiredLeases();
    expect(recovered).toBeGreaterThanOrEqual(1);

    const reloaded = await prisma.backgroundJob.findUnique({ where: { id: job.id } });
    expect(reloaded?.status).toBe("PENDING");
    expect(reloaded?.lockedBy).toBeNull();
  });
});
