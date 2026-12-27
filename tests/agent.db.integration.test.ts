import { PrismaClient, type NdrReasonCode } from "@prisma/client";
import { v4 as uuidv4 } from "uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ConversationOrchestrator } from "../backend/src/agents/conversationOrchestrator.service.js";
import { OutcomeExecutorService } from "../backend/src/agents/outcomeExecutor.service.js";
import { scheduleSingleReminderIfConfigured } from "../backend/src/agents/reminder.service.js";
import { SarvamClient } from "../backend/src/integrations/sarvam/client.js";
import type { AgentDecision } from "../backend/src/integrations/sarvam/schemas.js";
import { TmsClient } from "../backend/src/integrations/tms/client.js";
import { PostgresTmsRateLimiter } from "../backend/src/integrations/tms/rateLimiter.js";
import { OptOutService } from "../backend/src/services/optOut.service.js";
import { TmsIngestionService } from "../backend/src/services/tmsIngestion.service.js";
import { TmsWriteService } from "../backend/src/services/tmsWrite.service.js";

function decisionRes(decision: Partial<AgentDecision>) {
  const full: AgentDecision = {
    detected_language: "english",
    script: "latin",
    intent: "reattempt",
    sentiment: "neutral",
    suggested_outcome: "reattempt",
    requested_date: null,
    requested_slot: null,
    required_information: [],
    information_complete: false,
    customer_confirmation: false,
    stop_requested: false,
    abusive_content: false,
    off_topic: false,
    ambiguous_request: false,
    needs_human: false,
    response_text: "How can I help with your delivery?",
    ...decision,
  };
  return new Response(
    JSON.stringify({
      model: "sarvam-105b",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(full) } }],
      usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function tmsJson(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function nextValidIstDate(): string {
  const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
  ist.setUTCDate(ist.getUTCDate() + 1);
  if (ist.getUTCDay() === 0) ist.setUTCDate(ist.getUTCDate() + 1);
  return ist.toISOString().slice(0, 10);
}

describe("Phase 3 Agent PostgreSQL Integration Tests", () => {
  const prisma = new PrismaClient();
  const tag = uuidv4().slice(0, 8);
  const createdAwbs: string[] = [];
  const createdBrands: string[] = [];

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
    if (createdBrands.length > 0) {
      await prisma.brandConfig.deleteMany({ where: { brandCode: { in: createdBrands } } });
    }
    await prisma.backgroundJob.deleteMany({ where: { dedupeKey: { contains: tag } } });
    await prisma.tmsRateLimitBucket.deleteMany({});
    await prisma.$disconnect();
  });

  async function seedNdr(
    suffix: string,
    reasonCode: NdrReasonCode = "CUSTOMER_NOT_REACHABLE",
    preferredLanguage: string | null = "en",
  ) {
    const awb = `AWBAG${tag}${suffix}`;
    const ndrId = `NDRAG${tag}${suffix}`;
    const phone = `98755${String(Math.floor(Math.random() * 89999) + 10000)}`;
    createdAwbs.push(awb);
    const tmsClient = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "mock",
      rateLimiter: new PostgresTmsRateLimiter(prisma, `ag-${tag}-${suffix}`, 29),
      fetchFn: vi.fn<typeof fetch>(),
    });
    const ingestion = new TmsIngestionService(prisma, tmsClient);
    return {
      awb,
      phone,
      ...(await ingestion.ingestNdrItem(
        {
          ndr_id: ndrId,
          awb,
          brand: "Wakefit",
          reason_code: reasonCode,
          courier_remark: "test",
          attempt_no: 1,
          attempted_at: new Date().toISOString(),
          payment_mode: "COD",
          cod_amount: 799,
          customer: { name: "Synth User", phone, preferred_language: preferredLanguage },
          address: { line1: "Flat 99 Secret Lane", city: "Mumbai", pincode: "400013" },
          items: [{ sku: "S1", name: "Pillow", qty: 1 }],
        },
        "POLL",
      )),
    };
  }

  it("handles full reattempt confirmation flow, persists ModelUsage, and blocks duplicate inbound messages", async () => {
    const { ndrEventId, awb } = await seedNdr("REATT");
    const date = nextValidIstDate();
    const sarvamFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        decisionRes({
          suggested_outcome: "reattempt",
          requested_date: date,
          requested_slot: "morning",
          information_complete: true,
          response_text: `Confirm delivery on ${date} morning?`,
        }),
      )
      .mockResolvedValueOnce(
        decisionRes({
          suggested_outcome: "reattempt",
          customer_confirmation: true,
          information_complete: true,
          response_text: "Confirmed!",
        }),
      );
    const tmsFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      tmsJson({
        awb,
        status: "REATTEMPT_SCHEDULED",
        next_attempt: { date, slot: "morning" },
        address: { line1: "Flat 99", city: "Mumbai", pincode: "400013" },
        payment_mode: "COD",
        payment_link: null,
        opted_out: false,
      }),
    );

    const tmsClient = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "mock",
      rateLimiter: new PostgresTmsRateLimiter(prisma, `rl-reatt-${tag}`, 29),
      fetchFn: tmsFetch,
    });
    const writes = new TmsWriteService(prisma, tmsClient);
    const orchestrator = new ConversationOrchestrator(
      prisma,
      new SarvamClient({ apiKey: "mock", fetchFn: sarvamFetch }),
      new OutcomeExecutorService(prisma, writes, tmsClient),
      new OptOutService(prisma, writes),
      tmsClient,
    );

    const started = await orchestrator.startConversationForNdr(ndrEventId);
    const turn1 = await orchestrator.handleCustomerMessage({
      conversationId: started.conversationId,
      messageText: "Deliver tomorrow morning please",
      externalMsgId: `m1-${tag}`,
    });
    expect(turn1.state).toBe("AWAITING_CONFIRMATION");
    expect(tmsFetch).not.toHaveBeenCalled(); // Confirmation mandatory!

    // Duplicate inbound message ignored
    const dup = await orchestrator.handleCustomerMessage({
      conversationId: started.conversationId,
      messageText: "Deliver tomorrow morning please",
      externalMsgId: `m1-${tag}`,
    });
    expect(dup.duplicate).toBe(true);
    expect(sarvamFetch).toHaveBeenCalledTimes(1);

    // Explicit confirmation executes TMS write
    const turn2 = await orchestrator.handleCustomerMessage({
      conversationId: started.conversationId,
      messageText: "Yes, correct",
      externalMsgId: `m2-${tag}`,
    });
    expect(turn2.state).toBe("RESOLVED");
    expect(turn2.outcome).toBe("REATTEMPT");
    expect(tmsFetch).toHaveBeenCalledTimes(1);

    const usageCount = await prisma.modelUsage.count({
      where: { conversationId: started.conversationId, model: "sarvam-105b", usageReported: true },
    });
    expect(usageCount).toBe(2);
  });

  it("keeps raw address and pincode out of Sarvam and validates pincode before confirming secure address form", async () => {
    const { ndrEventId, awb } = await seedNdr("ADDR", "ADDRESS_ISSUE");
    const capturedSarvamBodies: string[] = [];
    const sarvamFetch = vi.fn<typeof fetch>(async (_u, init) => {
      capturedSarvamBodies.push(String(init?.body));
      return decisionRes({
        suggested_outcome: "address_update",
        response_text: "Please use the secure form.",
      });
    });
    const tmsFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(tmsJson({ pincode: "41102", valid: false, serviceable: false }))
      .mockResolvedValueOnce(tmsJson({ pincode: "400013", valid: true, serviceable: true }))
      .mockResolvedValueOnce(tmsJson({ pincode: "400013", valid: true, serviceable: true }))
      .mockResolvedValueOnce(tmsJson({ pincode: "400013", valid: true, serviceable: true }))
      .mockResolvedValueOnce(
        tmsJson({
          awb,
          status: "NDR",
          address: { line1: "Flat 302 Secure", landmark: "SBI ATM", city: "Mumbai", pincode: "400013" },
          payment_mode: "COD",
          opted_out: false,
        }),
      );

    const tmsClient = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "mock",
      rateLimiter: new PostgresTmsRateLimiter(prisma, `rl-addr-${tag}`, 29),
      fetchFn: tmsFetch,
    });
    const writes = new TmsWriteService(prisma, tmsClient);
    const orchestrator = new ConversationOrchestrator(
      prisma,
      new SarvamClient({ apiKey: "mock", fetchFn: sarvamFetch }),
      new OutcomeExecutorService(prisma, writes, tmsClient),
      new OptOutService(prisma, writes),
      tmsClient,
    );

    const started = await orchestrator.startConversationForNdr(ndrEventId);
    const freeTextTurn = await orchestrator.handleCustomerMessage({
      conversationId: started.conversationId,
      messageText: "Flat 302 Secret Tower near SBI ATM pincode 400013",
    });
    expect(freeTextTurn.state).toBe("COLLECTING_ADDRESS");
    expect(capturedSarvamBodies[0]).not.toContain("Secret Tower");
    expect(capturedSarvamBodies[0]).not.toContain("400013");

    const badPin = await orchestrator.submitSecureAddressForm({
      conversationId: started.conversationId,
      line1: "Flat 302 Secure",
      landmark: "SBI ATM",
      city: "Pune",
      pincode: "41102",
    });
    expect(badPin.accepted).toBe(false);

    const goodPin = await orchestrator.submitSecureAddressForm({
      conversationId: started.conversationId,
      line1: "Flat 302 Secure",
      landmark: "SBI ATM",
      city: "Mumbai",
      pincode: "400013",
    });
    expect(goodPin.accepted).toBe(true);
    expect(goodPin.state).toBe("AWAITING_CONFIRMATION");

    const confirmed = await orchestrator.confirmAndExecuteProposal({
      conversationId: started.conversationId,
    });
    expect(confirmed.state).toBe("RESOLVED");
    expect(confirmed.outcome).toBe("ADDRESS_UPDATE");
  }, 20_000);

  it("bypasses Sarvam on STOP, pauses AI during human takeover, and skips reminder when BrandConfig delay is null", async () => {
    const { ndrEventId, shipmentId } = await seedNdr("SAFETY");
    const sarvamFetch = vi.fn<typeof fetch>();
    const tmsFetch = vi.fn<typeof fetch>().mockResolvedValue(
      tmsJson({
        awb: "ANY",
        status: "NDR",
        address: { line1: "X", city: "Mumbai", pincode: "400013" },
        payment_mode: "COD",
        opted_out: true,
      }),
    );
    const tmsClient = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "mock",
      rateLimiter: new PostgresTmsRateLimiter(prisma, `rl-saf-${tag}`, 29),
      fetchFn: tmsFetch,
    });
    const writes = new TmsWriteService(prisma, tmsClient);
    const orchestrator = new ConversationOrchestrator(
      prisma,
      new SarvamClient({ apiKey: "mock", fetchFn: sarvamFetch }),
      new OutcomeExecutorService(prisma, writes, tmsClient),
      new OptOutService(prisma, writes),
      tmsClient,
    );

    const started = await orchestrator.startConversationForNdr(ndrEventId);
    // Unconfigured reminder delay must NOT invent an interval
    const remSkipped = await scheduleSingleReminderIfConfigured(prisma, {
      conversationId: started.conversationId,
      shipmentId,
      ndrEventId,
      brandConfig: null,
    });
    expect(remSkipped.scheduled).toBe(false);
    expect(remSkipped.reason).toBe("REMINDER_DELAY_NOT_CONFIGURED");

    // Human takeover pauses AI completely
    await prisma.conversation.update({
      where: { id: started.conversationId },
      data: { controlMode: "HUMAN" },
    });
    const paused = await orchestrator.handleCustomerMessage({
      conversationId: started.conversationId,
      messageText: "Hello can you help?",
    });
    expect(paused.pausedForHuman).toBe(true);
    expect(sarvamFetch).not.toHaveBeenCalled();

    // Release takeover, send STOP -> still bypasses Sarvam completely!
    await prisma.conversation.update({
      where: { id: started.conversationId },
      data: { controlMode: "AI" },
    });
    const stopped = await orchestrator.handleCustomerMessage({
      conversationId: started.conversationId,
      messageText: "STOP",
    });
    expect(stopped.state).toBe("OPTED_OUT");
    expect(sarvamFetch).not.toHaveBeenCalled();
  });

  it("handles UNKNOWN TMS outcome honestly without marking conversation RESOLVED", async () => {
    const { ndrEventId } = await seedNdr("UNK");
    const date = nextValidIstDate();
    const sarvamFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        decisionRes({
          suggested_outcome: "reattempt",
          requested_date: date,
          requested_slot: "afternoon",
          information_complete: true,
          response_text: "Confirm afternoon delivery?",
        }),
      )
      .mockResolvedValueOnce(
        decisionRes({
          suggested_outcome: "reattempt",
          customer_confirmation: true,
          information_complete: true,
          response_text: "Confirming now.",
        }),
      );
    const tmsFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(Object.assign(new Error("timeout"), { name: "AbortError" }));
    const tmsClient = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "mock",
      rateLimiter: new PostgresTmsRateLimiter(prisma, `rl-unk-${tag}`, 29),
      fetchFn: tmsFetch,
    });
    const writes = new TmsWriteService(prisma, tmsClient);
    const orchestrator = new ConversationOrchestrator(
      prisma,
      new SarvamClient({ apiKey: "mock", fetchFn: sarvamFetch }),
      new OutcomeExecutorService(prisma, writes, tmsClient),
      new OptOutService(prisma, writes),
      tmsClient,
    );

    const started = await orchestrator.startConversationForNdr(ndrEventId);
    await orchestrator.handleCustomerMessage({
      conversationId: started.conversationId,
      messageText: "Deliver tomorrow afternoon",
    });
    const afterConfirm = await orchestrator.handleCustomerMessage({
      conversationId: started.conversationId,
      messageText: "Yes",
    });
    expect(afterConfirm.state).toBe("RECONCILING");
    expect(afterConfirm.replyText).toContain("verifying");
  });
});
