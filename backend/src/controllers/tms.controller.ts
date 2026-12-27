import crypto from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import { getEnv } from "../config/env.js";
import { getPrisma } from "../config/prisma.js";
import { getTmsClient, getTmsRateLimiter } from "../integrations/tms/index.js";
import { tmsWebhookEnvelopeSchema } from "../integrations/tms/schemas.js";
import { TmsIngestionService } from "../services/tmsIngestion.service.js";
import { TmsWebhookService } from "../services/tmsWebhook.service.js";
import { drainPendingJobs, isServerlessRuntime } from "../services/backgroundJobDrain.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { UnauthorizedError } from "../utils/errors.js";

function verifyOptionalWebhookToken(req: Request): void {
  const expected = getEnv().TMS_WEBHOOK_TOKEN;
  if (!expected) return;

  const provided = String(req.params.token ?? req.header("x-webhook-token") ?? "");
  if (!provided) {
    throw new UnauthorizedError("Missing webhook verification token");
  }
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    throw new UnauthorizedError("Invalid webhook verification token");
  }
}

export const receiveTmsWebhookHandler = asyncHandler(async (req: Request, res: Response) => {
  verifyOptionalWebhookToken(req);

  const parsed = tmsWebhookEnvelopeSchema.parse(req.body);
  const prisma = getPrisma();
  const client = getTmsClient();
  const ingestion = new TmsIngestionService(prisma, client);
  const webhooks = new TmsWebhookService(prisma, client, ingestion);

  const result = await webhooks.acceptWebhook(parsed);

  // On stateless serverless runtimes, attempt a bounded inline drain AFTER durable persistence.
  // If it fails or times out, the durable PostgreSQL job remains PENDING/LOCKED for cron retry.
  let inlineProcessed = false;
  if (!result.duplicate && result.jobId && isServerlessRuntime()) {
    try {
      const drained = await drainPendingJobs({
        onlyJobId: result.jobId,
        maxJobs: 1,
        maxDurationMs: 8_000,
      });
      inlineProcessed = drained.completed === 1;
    } catch {
      inlineProcessed = false;
    }
  }

  res.status(result.duplicate ? 200 : 202).json({
    accepted: true,
    duplicate: result.duplicate,
    webhookEventId: result.webhookEventId,
    eventKey: result.eventKey,
    ...(isServerlessRuntime() ? { inlineProcessed } : {}),
  });
});

export const tmsMetricsHandler = asyncHandler(async (_req: Request, res: Response) => {
  const prisma = getPrisma();
  const limiterMetrics = await getTmsRateLimiter().getMetrics();
  const [cursors, writeCounts] = await Promise.all([
    prisma.tmsSyncCursor.findMany({ orderBy: { syncScope: "asc" } }),
    prisma.tmsWriteIntent.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);

  res.json({
    data: {
      rateLimiter: limiterMetrics,
      syncCursors: cursors,
      writeIntentsByStatus: writeCounts.map((w) => ({
        status: w.status,
        count: w._count._all,
      })),
    },
  });
});

export const tmsWritesListHandler = asyncHandler(async (_req: Request, res: Response) => {
  const prisma = getPrisma();
  const items = await prisma.tmsWriteIntent.findMany({
    take: 50,
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      shipmentId: true,
      ndrEventId: true,
      actionType: true,
      idempotencyKey: true,
      logicalOperationKey: true,
      payloadFingerprint: true,
      status: true,
      attemptCount: true,
      lastHttpStatus: true,
      lastErrorCode: true,
      nextRetryAt: true,
      lastReconciledAt: true,
      succeededAt: true,
      createdAt: true,
      updatedAt: true,
      requestPayloadSanitized: true,
      responseSanitized: true,
    },
  });
  res.json({ items });
});

export const tmsPincodeCheckHandler = asyncHandler(async (req: Request, res: Response) => {
  const pincode = String(req.params.pincode);
  const data = await getTmsClient().checkPincode(pincode, { correlationId: req.correlationId });
  res.json({ data });
});

export const enqueueTmsSyncSchema = z.object({
  mode: z.enum(["initial", "open", "closed"]).default("open"),
});

export const enqueueTmsSyncHandler = asyncHandler(async (req: Request, res: Response) => {
  const { mode } = enqueueTmsSyncSchema.parse(req.body ?? {});
  const prisma = getPrisma();
  const jobType =
    mode === "initial"
      ? "TMS_INITIAL_SYNC"
      : mode === "closed"
        ? "TMS_CLOSED_RECONCILE"
        : "TMS_OPEN_POLL";
  const bucket = Math.floor(Date.now() / 60_000);
  const job = await prisma.backgroundJob.upsert({
    where: { dedupeKey: `${jobType}:manual:${bucket}` },
    update: {},
    create: {
      jobType,
      dedupeKey: `${jobType}:manual:${bucket}`,
      priority: 40,
      payloadJson: { requestedBy: req.opsActor?.sub ?? "ops" },
    },
  });
  let drained = undefined;
  if (isServerlessRuntime()) {
    try {
      drained = await drainPendingJobs({
        onlyJobId: job.id,
        maxJobs: 1,
        maxDurationMs: 12_000,
      });
    } catch {
      drained = undefined;
    }
  }

  res.status(202).json({
    queued: true,
    jobId: job.id,
    jobType: job.jobType,
    ...(drained ? { drained } : {}),
  });
});

export const enqueueTmsReconcileHandler = asyncHandler(async (_req: Request, res: Response) => {
  const prisma = getPrisma();
  const pending = await prisma.tmsWriteIntent.findMany({
    where: { status: { in: ["UNKNOWN", "RECONCILING"] } },
    take: 50,
    select: { id: true },
  });

  for (const row of pending) {
    await prisma.backgroundJob.upsert({
      where: { dedupeKey: `reconcile:${row.id}` },
      update: { status: "PENDING", runAt: new Date() },
      create: {
        jobType: "TMS_RECONCILE_UNKNOWN",
        dedupeKey: `reconcile:${row.id}`,
        payloadJson: { writeIntentId: row.id },
        priority: 15,
      },
    });
  }

  let drained = undefined;
  if (pending.length > 0 && isServerlessRuntime()) {
    try {
      drained = await drainPendingJobs({ maxJobs: Math.min(5, pending.length), maxDurationMs: 12_000 });
    } catch {
      drained = undefined;
    }
  }

  res.status(202).json({ queued: pending.length, ...(drained ? { drained } : {}) });
});
