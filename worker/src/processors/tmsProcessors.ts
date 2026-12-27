import type { BackgroundJob, PrismaClient } from "@prisma/client";
import {
  PostgresTmsRateLimiter,
  TmsClient,
  TmsIngestionService,
  TmsWebhookService,
  TmsWriteService,
  VoiceCallService,
  getEnv,
  getVoiceProvider,
} from "@dellivery/backend/tms";
import { registerProcessor } from "./index.js";

export function registerTmsProcessors(prisma: PrismaClient): {
  ingestion: TmsIngestionService;
  writes: TmsWriteService;
  webhooks: TmsWebhookService;
} {
  const env = getEnv();
  const rateLimiter = new PostgresTmsRateLimiter(
    prisma,
    env.TMS_API_KEY || "unconfigured",
    env.TMS_RATE_LIMIT_PER_MIN,
  );
  const client = new TmsClient({
    baseUrl: env.TMS_BASE_URL,
    apiKey: env.TMS_API_KEY,
    timeoutMs: env.TMS_REQUEST_TIMEOUT_MS,
    maxRetries: env.TMS_MAX_RETRIES,
    rateLimiter,
  });

  const ingestion = new TmsIngestionService(prisma, client);
  const writes = new TmsWriteService(prisma, client);
  const webhooks = new TmsWebhookService(prisma, client, ingestion);

  registerProcessor("TMS_INITIAL_SYNC", async () => {
    await ingestion.syncNdrFeed("open", {
      syncScope: "initial_open",
      perPage: 50,
      maxPages: 100,
      resumeFromCursor: true,
    });
    await ingestion.syncNdrFeed("closed", {
      syncScope: "initial_closed",
      perPage: 50,
      maxPages: 100,
      resumeFromCursor: true,
    });
  });

  registerProcessor("TMS_OPEN_POLL", async () => {
    await ingestion.syncNdrFeed("open", {
      syncScope: "open_poll",
      perPage: 50,
      maxPages: 10, // Conservative per-tick budget to preserve rate-limit headroom
      resumeFromCursor: false,
    });
  });

  registerProcessor("TMS_CLOSED_RECONCILE", async () => {
    await ingestion.syncNdrFeed("closed", {
      syncScope: "closed_reconcile",
      perPage: 50,
      maxPages: 10,
      resumeFromCursor: true,
    });
  });

  registerProcessor("TMS_WEBHOOK_PROCESS", async (job: BackgroundJob) => {
    const payload = job.payloadJson as { webhookEventId?: string };
    if (!payload.webhookEventId) {
      throw new Error("Missing webhookEventId in TMS_WEBHOOK_PROCESS job payload");
    }
    await webhooks.processStoredWebhook(payload.webhookEventId, job.id);
  });

  registerProcessor("TMS_WRITE_EXECUTE", async (job: BackgroundJob) => {
    const payload = job.payloadJson as { writeIntentId?: string };
    if (!payload.writeIntentId) {
      throw new Error("Missing writeIntentId in TMS_WRITE_EXECUTE job payload");
    }
    await writes.executeIntent(payload.writeIntentId, job.id);
  });

  registerProcessor("TMS_RECONCILE_UNKNOWN", async (job: BackgroundJob) => {
    const payload = job.payloadJson as { writeIntentId?: string };
    if (!payload.writeIntentId) {
      throw new Error("Missing writeIntentId in TMS_RECONCILE_UNKNOWN job payload");
    }
    await writes.reconcileUnknownIntent(payload.writeIntentId, job.id);
  });

  registerProcessor("TMS_SHIPMENT_STATUS_SYNC", async (job: BackgroundJob) => {
    const payload = job.payloadJson as { awb?: string };
    if (!payload.awb) {
      throw new Error("Missing awb in TMS_SHIPMENT_STATUS_SYNC job payload");
    }
    await ingestion.syncShipmentStatus(payload.awb, job.id);
  });

  // At-most-one chat reminder processor (never sends a second reminder)
  registerProcessor("CONVERSATION_REMINDER", async (job: BackgroundJob) => {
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

  // Single outbound voice reminder processor (replaces chat reminder when enabled)
  registerProcessor("VOICE_REMINDER", async (job: BackgroundJob) => {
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

  return { ingestion, writes, webhooks };
}
