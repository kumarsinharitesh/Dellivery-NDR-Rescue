import { PrismaClient } from "@prisma/client";
import { v4 as uuidv4 } from "uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { TmsClient } from "../backend/src/integrations/tms/client.js";
import { PostgresTmsRateLimiter } from "../backend/src/integrations/tms/rateLimiter.js";
import { MockVoiceProvider } from "../backend/src/integrations/voice/mock.provider.js";
import type { VoiceProvider } from "../backend/src/integrations/voice/provider.js";
import { TmsIngestionService } from "../backend/src/services/tmsIngestion.service.js";
import { VoiceCallService, resolveReminderChannel } from "../backend/src/services/voiceCall.service.js";
import { hashOpaqueToken } from "../backend/src/utils/crypto.js";

describe("Voice Cross-Channel Idempotency & Webhook DB Integration", () => {
  const prisma = new PrismaClient();
  const tag = uuidv4().slice(0, 8);
  const createdAwbs: string[] = [];

  beforeAll(async () => {
    await prisma.$queryRaw`SELECT 1`;
  });

  afterAll(async () => {
    if (createdAwbs.length > 0) {
      const shipments = await prisma.shipment.findMany({
        where: { awb: { in: createdAwbs } },
        select: { customerPhoneHash: true },
      });
      await prisma.optOut.deleteMany({
        where: { phoneHash: { in: shipments.map((s) => s.customerPhoneHash) } },
      });
      await prisma.shipment.deleteMany({ where: { awb: { in: createdAwbs } } });
    }
    await prisma.voiceWebhookEvent.deleteMany({ where: { providerCallId: { contains: tag } } });
    await prisma.backgroundJob.deleteMany({ where: { dedupeKey: { contains: tag } } });
    await prisma.tmsRateLimitBucket.deleteMany({});
    await prisma.$disconnect();
  });

  async function seedConv(suffix: string) {
    const awb = `AWBVC${tag}${suffix}`;
    const ndrId = `NDRVC${tag}${suffix}`;
    const phone = `98744${String(Math.floor(Math.random() * 89999) + 10000)}`;
    createdAwbs.push(awb);
    const tmsClient = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "mock",
      rateLimiter: new PostgresTmsRateLimiter(prisma, `vc-${tag}-${suffix}`, 29),
      fetchFn: vi.fn<typeof fetch>(),
    });
    const ingestion = new TmsIngestionService(prisma, tmsClient);
    const ingested = await ingestion.ingestNdrItem(
      {
        ndr_id: ndrId,
        awb,
        brand: "Wakefit",
        reason_code: "CUSTOMER_NOT_REACHABLE",
        courier_remark: "test",
        attempt_no: 1,
        attempted_at: new Date().toISOString(),
        payment_mode: "COD",
        cod_amount: 599,
        customer: { name: "Synthetic Voice Test", phone, preferred_language: "en" },
        address: { line1: "Flat 101 Synthetic", city: "Mumbai", pincode: "400013" },
        items: [{ sku: "S1", name: "Pillow", qty: 1 }],
      },
      "POLL",
    );
    const conv = await prisma.conversation.create({
      data: {
        ndrEventId: ingested.ndrEventId,
        tokenHash: hashOpaqueToken(`tok-${tag}-${suffix}`, "secret"),
        state: "WAITING_CUSTOMER",
        detectedLanguage: "english",
      },
    });
    return { ...ingested, conversationId: conv.id };
  }

  it("enforces exactly one voice reminder across duplicate attempts and cancels pending chat reminder", async () => {
    const { conversationId, shipmentId, ndrEventId } = await seedConv("ONE");
    await prisma.backgroundJob.create({
      data: {
        jobType: "CONVERSATION_REMINDER",
        dedupeKey: `reminder:${conversationId}`,
        shipmentId,
        ndrEventId,
      },
    });

    const service = new VoiceCallService(prisma, new MockVoiceProvider());
    const first = await service.dispatchVoiceReminder({ conversationId });
    const second = await service.dispatchVoiceReminder({ conversationId });

    expect(first.dispatched).toBe(true);
    expect(second.reused).toBe(true);
    expect(second.providerCallId).toBe(first.providerCallId);

    const chatJob = await prisma.backgroundJob.findUnique({
      where: { dedupeKey: `reminder:${conversationId}` },
    });
    expect(chatJob?.status).toBe("CANCELLED");
    expect(resolveReminderChannel(null, false, false)).toBe("CHAT");
  });

  it("marks uncertain provider submission UNKNOWN_SUBMISSION and refuses blind redial", async () => {
    const { conversationId } = await seedConv("UNK");
    const unknownProvider: VoiceProvider = {
      name: "mock",
      validateProviderConfiguration: () => ({ valid: true, missing: [] }),
      initiateCall: vi.fn().mockResolvedValue({
        accepted: false,
        providerCallId: null,
        submitStatus: "UNKNOWN_SUBMISSION",
        providerStatus: "unknown",
        httpStatus: null,
        errorCode: "EXOTEL_NETWORK_TIMEOUT",
      }),
      getCallStatus: vi.fn(),
      terminateCall: vi.fn(),
      handleStatusWebhook: vi.fn(),
    };
    const service = new VoiceCallService(prisma, unknownProvider);
    const first = await service.dispatchVoiceReminder({ conversationId });
    const retry = await service.dispatchVoiceReminder({ conversationId });

    expect(first.status).toBe("UNKNOWN_SUBMISSION");
    expect(retry.reused).toBe(true);
    expect(retry.status).toBe("UNKNOWN_SUBMISSION");
    expect(unknownProvider.initiateCall).toHaveBeenCalledTimes(1);
  });

  it("deduplicates duplicate voice callbacks and escalates failed call to NEEDS_HUMAN without redialing", async () => {
    const { conversationId } = await seedConv("CB");
    const mock = new MockVoiceProvider();
    const service = new VoiceCallService(prisma, mock);
    const dispatched = await service.dispatchVoiceReminder({ conversationId });

    const cbPayload = { CallSid: dispatched.providerCallId, Status: "no-answer", Duration: "0" };
    const r1 = await service.processStatusWebhook(cbPayload);
    const r2 = await service.processStatusWebhook(cbPayload);
    expect(r1.duplicate).toBe(false);
    expect(r2.duplicate).toBe(true);

    const conv = await prisma.conversation.findUnique({ where: { id: conversationId } });
    expect(conv?.state).toBe("NEEDS_HUMAN");
  });
});
