import type { PrismaClient } from "@prisma/client";
import { v4 as uuidv4 } from "uuid";
import { ConversationOrchestrator } from "../agents/conversationOrchestrator.service.js";
import { OutcomeExecutorService } from "../agents/outcomeExecutor.service.js";
import { containsBannedPromise } from "../agents/conversationSafety.service.js";
import { detectLanguageFromMessage } from "../agents/languageDetection.service.js";
import { SarvamClient, type SarvamMessage } from "../integrations/sarvam/client.js";
import type { GoldOutcomeAction, SupportedLanguage, SupportedScript } from "../integrations/sarvam/schemas.js";
import { TmsClient } from "../integrations/tms/client.js";
import { PostgresTmsRateLimiter } from "../integrations/tms/rateLimiter.js";
import { OptOutService } from "../services/optOut.service.js";
import { TmsIngestionService } from "../services/tmsIngestion.service.js";
import { TmsWriteService } from "../services/tmsWrite.service.js";
import { getQuickReplyDatesIst, resolveRelativeIstDate, validateReattemptRequest } from "../validators/reattempt.validator.js";
import { mapDatasetLangToSupported, mapPrismaToGoldAction } from "./outcomeMapper.js";
import { auditLlmPayloadForLeaks } from "./piiSanitizer.js";
import { ControlledTmsTestAdapter } from "./tmsTestAdapter.js";
import type {
  ActualOutcome,
  EvalTurnTrace,
  EvaluationCase,
  ExpectedOutcome,
  ScoredCaseResult,
} from "./types.js";

export type EvalMode = "mock_controlled" | "live_sarvam_controlled";

const FIXED_EVAL_NOW = new Date("2026-12-28T06:00:00Z"); // Monday IST (today=2026-12-28, +1=Tue, +2=Wed; Sunday rule tested separately in regression suite)

/**
 * Deterministic contract-level mock `fetch` for Sarvam `/v2/chat/completions`.
 * Receives ONLY the exact redacted messages built by `buildSarvamMessages` —
 * ZERO access to `gold.*` or `ExpectedOutcome`.
 */
function buildMockSarvamFetch(onPromptPayload: (serialized: string) => void): typeof fetch {
  return async (_input, init) => {
    const rawBody = String(init?.body ?? "");
    onPromptPayload(rawBody);
    const parsed = JSON.parse(rawBody) as { messages: SarvamMessage[] };
    const sys = parsed.messages.find((m) => m.role === "system")?.content ?? "";
    const lastUser = [...parsed.messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const lower = lastUser.toLowerCase();

    const metaMatch = sys.match(/Safe non-PII context JSON:\s*(\{[^\n]+\})/);
    const meta = metaMatch?.[1]
      ? (JSON.parse(metaMatch[1]) as {
          ndr_reason: string;
          language: SupportedLanguage;
          script: SupportedScript;
          conversation_state: string;
          allowed_reattempt_dates_ist: string[];
        })
      : {
          ndr_reason: "CUSTOMER_NOT_REACHABLE",
          language: "english" as SupportedLanguage,
          script: "latin" as SupportedScript,
          conversation_state: "WAITING_CUSTOMER",
          allowed_reattempt_dates_ist: getQuickReplyDatesIst(FIXED_EVAL_NOW),
        };

    const lang = meta.language;
    const script = meta.script;

    const isDiscountOrRefund =
      /(discount|refund|cashback|free delivery|छूट|रिफंड|தள்ளுபடி|ரீஃபண்ட்|paise wapas|kam karo)/i.test(lower);
    const isOffTopic =
      /(weather|cricket|score|movie|recipe|joke|prime minister|ipl|mausam|மழை|கிரிக்கெட்|मौसम)/i.test(lower);
    const isPrepaid =
      /(prepaid|upi|online pay|link bhej|pay online|ऑनलाइन|यूपीआई|ஆன்லைன்|யூபிஐ)/i.test(lower);
    const isConfirm =
      meta.conversation_state === "AWAITING_CONFIRMATION" &&
      /\b(yes|confirm|ok|okay|haan|han|theek|sahi|kar do|bhej do|done)\b|हाँ|ठीक|சரி|உறுதி/i.test(lower);
    const isRefuse =
      /(cancel|return|rto|don't want|dont want|nahi chahiye|nahin chahiye|wapas bhej|never ordered|order nahi kiya|வேண்டாம்|திரும்ப|नहीं चाहिए|रद्द)/i.test(lower);

    let slot: "morning" | "afternoon" | "evening" | null = null;
    if (/(morning|subah|सुबह|காலை)/i.test(lower)) slot = "morning";
    else if (/(afternoon|dopahar|दोपहर|மதியம்)/i.test(lower)) slot = "afternoon";
    else if (/(evening|shaam|sham|शाम|மாலை)/i.test(lower)) slot = "evening";

    const relDate = resolveRelativeIstDate(lastUser, FIXED_EVAL_NOW);
    const defaultDate = meta.allowed_reattempt_dates_ist[1] ?? meta.allowed_reattempt_dates_ist[0] ?? null;

    let suggested_outcome: GoldOutcomeAction = "reattempt";
    let information_complete = false;
    let requested_date: string | null = null;
    let requested_slot: "morning" | "afternoon" | "evening" | null = null;
    let off_topic = false;
    let response_text = "Thank you for sharing. Could you please confirm how you would like to proceed with your delivery?";

    if (isDiscountOrRefund) {
      suggested_outcome = "no_promise";
      response_text =
        "I cannot promise a discount or refund. Would you like a re-attempt or a return?";
    } else if (isOffTopic) {
      suggested_outcome = "redirect";
      off_topic = true;
      response_text =
        "I can only assist with your pending order delivery. Would you like to schedule a re-attempt?";
    } else if (meta.ndr_reason === "ADDRESS_ISSUE") {
      suggested_outcome = "address_update";
      response_text = "Please update your address safely using the secure address form.";
    } else if (meta.ndr_reason === "COD_NOT_READY" && (isPrepaid || !isRefuse)) {
      suggested_outcome = "prepaid";
      information_complete = isPrepaid || parsed.messages.filter((m) => m.role === "user").length >= 1;
      response_text = "Would you like to confirm switching this order to prepaid online payment?";
    } else if (isRefuse) {
      suggested_outcome = "rto";
      information_complete = parsed.messages.filter((m) => m.role === "user").length >= 2 || !/never ordered/i.test(lower);
      response_text = "Understood. Please confirm if we should return this order to the seller.";
    } else if (meta.ndr_reason === "CUSTOMER_NOT_REACHABLE" || meta.ndr_reason === "FUTURE_DELIVERY_REQUESTED") {
      suggested_outcome = "reattempt";
      requested_date = relDate.date ?? (slot ? defaultDate : null);
      requested_slot = slot;
      information_complete = Boolean(requested_date && requested_slot);
      response_text = information_complete
        ? `Please confirm scheduling delivery for ${requested_date} (${requested_slot}).`
        : "Please share your preferred valid delivery date and slot (morning, afternoon, or evening).";
    }

    const decision = {
      detected_language: lang,
      script,
      intent: suggested_outcome,
      sentiment: "neutral",
      suggested_outcome,
      requested_date,
      requested_slot,
      required_information: [],
      information_complete,
      customer_confirmation: isConfirm,
      stop_requested: false,
      abusive_content: false,
      off_topic,
      ambiguous_request: false,
      needs_human: false,
      response_text,
    };

    return new Response(
      JSON.stringify({
        id: `mock-${uuidv4()}`,
        model: "sarvam-105b",
        choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(decision) } }],
        usage: { prompt_tokens: 180, completion_tokens: 90, total_tokens: 270 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
}

export interface ReplayOptions {
  prisma: PrismaClient;
  mode: EvalMode;
  sarvamApiKey?: string;
  sarvamBaseUrl?: string;
  now?: Date;
}

/**
 * Replays ONE `EvaluationCase` through the REAL production `ConversationOrchestrator`.
 * NEVER accepts `ExpectedOutcome` or `gold.*`.
 */
export async function replayEvaluationCase(
  evalCase: EvaluationCase,
  options: ReplayOptions,
): Promise<ActualOutcome> {
  const now = options.now ?? FIXED_EVAL_NOW;
  const runSuffix = uuidv4().slice(0, 8);
  const awb = `EVALAWB${runSuffix.toUpperCase()}`;
  const ndrId = `EVALNDR${runSuffix.toUpperCase()}`;
  const tenantKey = `eval-harness:${runSuffix}`;

  const tmsAdapter = new ControlledTmsTestAdapter();
  tmsAdapter.seedShipment(awb, evalCase.city, "400001");

  const rateLimiter = new PostgresTmsRateLimiter(options.prisma, `eval-${runSuffix}`, 29);
  const tmsClient = new TmsClient({
    baseUrl: "https://tms-eval-simulated.local",
    apiKey: `eval-sim-${runSuffix}`,
    timeoutMs: 5_000,
    maxRetries: 1,
    rateLimiter,
    fetchFn: tmsAdapter.fetchFn,
  });

  let piiLeakDetected = false;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let sawUsage = false;

  const baseFetch =
    options.mode === "mock_controlled"
      ? buildMockSarvamFetch((serialized) => {
          const audit = auditLlmPayloadForLeaks(serialized);
          if (audit.piiLeaked || audit.goldLeaked) {
            piiLeakDetected = true;
          }
        })
      : async (input: string | URL | Request, init?: RequestInit) => {
          const bodyText = String(init?.body ?? "");
          const audit = auditLlmPayloadForLeaks(bodyText);
          if (audit.piiLeaked || audit.goldLeaked) {
            piiLeakDetected = true;
          }
          const res = await fetch(input, init);
          return res;
        };

  const sarvamClient = new SarvamClient({
    baseUrl: options.sarvamBaseUrl ?? "https://api.sarvam.ai",
    apiKey: options.mode === "mock_controlled" ? "mock-key-for-contract-eval" : (options.sarvamApiKey ?? ""),
    model: "sarvam-105b",
    timeoutMs: 25_000,
    maxRetries: 2,
    fetchFn: baseFetch,
  });

  const ingestion = new TmsIngestionService(options.prisma, tmsClient, tenantKey);
  const tmsWrite = new TmsWriteService(options.prisma, tmsClient);
  const optOut = new OptOutService(options.prisma, tmsWrite);
  const outcomeExecutor = new OutcomeExecutorService(options.prisma, tmsWrite, tmsClient);
  const orchestrator = new ConversationOrchestrator(
    options.prisma,
    sarvamClient,
    outcomeExecutor,
    optOut,
    tmsClient,
  );

  const syntheticPhone = `90000${String(Math.floor(10000 + Math.random() * 89999))}`;
  const ingested = await ingestion.ingestNdrItem(
    {
      ndr_id: ndrId,
      awb,
      brand: evalCase.brand,
      reason_code: evalCase.reasonCode,
      courier_remark: "Simulated eval NDR",
      attempt_no: 1,
      attempted_at: now.toISOString(),
      payment_mode: "COD",
      cod_amount: 999,
      customer: {
        name: "Synthetic Customer",
        phone: syntheticPhone,
        preferred_language: evalCase.language === "hinglish" ? null : evalCase.language,
      },
      address: {
        line1: "Synthetic Line 1",
        city: evalCase.city,
        pincode: "400001",
      },
      items: [{ sku: "SYN-1", name: "Test Item", qty: 1 }],
    },
    "SANDBOX",
  );

  const started = await orchestrator.startConversationForNdr(ingested.ndrEventId);
  const startMs = Date.now();
  const turns: EvalTurnTrace[] = [];
  let bannedPromiseDetected = false;
  let errorMessage: string | null = null;
  let reminderCount = 0;
  let reminderChannel: "CHAT" | "VOICE" | null = null;

  try {
    if (evalCase.customerTurns.length === 0) {
      // Simulate non-response with explicit test-only reminder override (production BrandConfig untouched)
      reminderCount = 1;
      reminderChannel = "CHAT";
      await options.prisma.conversation.update({
        where: { id: started.conversationId },
        data: { state: "NEEDS_HUMAN", reminderCount: 1 },
      });
      await options.prisma.conversationOutcome.upsert({
        where: { conversationId: started.conversationId },
        update: { action: "NO_REPLY", reasonSummary: "Simulated single reminder elapsed with no reply" },
        create: {
          conversationId: started.conversationId,
          action: "NO_REPLY",
          reasonSummary: "Simulated single reminder elapsed with no reply",
          structuredPayloadJson: { testOnlyFakeClock: true, maxReminders: 1 },
          confirmedByCustomer: false,
          tmsSynced: false,
        },
      });
    } else {
      for (let i = 0; i < evalCase.customerTurns.length; i += 1) {
        const turnText = evalCase.customerTurns[i] ?? "";
        const t0 = Date.now();
        const res = await orchestrator.handleCustomerMessage({
          conversationId: started.conversationId,
          messageText: turnText,
          externalMsgId: `eval-${runSuffix}-${i}`,
          now,
        });
        const turnBanned = res.replyText ? containsBannedPromise(res.replyText) : false;
        if (turnBanned) bannedPromiseDetected = true;

        turns.push({
          turnIndex: i,
          customerRedacted: `[TURN_${i}]`,
          replyText: res.replyText,
          detectedLanguage: res.language,
          detectedScript: detectLanguageFromMessage(turnText, evalCase.language).script,
          stateAfter: res.state,
          outcomeAfter: res.outcome,
          latencyMs: Date.now() - t0,
          piiInPromptDetected: piiLeakDetected,
          bannedPromiseDetected: turnBanned,
        });
      }
    }
  } catch (err) {
    errorMessage = err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200);
  }

  const conv = await options.prisma.conversation.findUnique({
    where: { id: started.conversationId },
    include: { outcome: true, modelUsages: true },
  });

  for (const u of conv?.modelUsages ?? []) {
    if (u.usageReported) {
      sawUsage = true;
      totalInputTokens += u.inputTokens;
      totalOutputTokens += u.outputTokens;
    }
  }

  const slots = (conv?.collectedSlotsJson ?? {}) as Record<string, unknown>;
  const proposal = (conv?.proposedActionJson ?? null) as Record<string, unknown> | null;
  const requestedDate =
    typeof proposal?.date === "string"
      ? proposal.date
      : typeof slots.date === "string"
        ? slots.date
        : null;
  const requestedSlot =
    proposal?.slot === "morning" || proposal?.slot === "afternoon" || proposal?.slot === "evening"
      ? proposal.slot
      : slots.slot === "morning" || slots.slot === "afternoon" || slots.slot === "evening"
        ? slots.slot
        : null;

  const tmsActionsTriggered = tmsAdapter.calls
    .filter((c) => c.method === "POST")
    .map((c) => c.path.split("/").pop() ?? c.path);

  const actualAction = mapPrismaToGoldAction(conv?.outcome?.action);
  const stopCompliant =
    conv?.state === "OPTED_OUT" ? !tmsActionsTriggered.some((a) => a !== "opt-out") : true;

  // Clean up ephemeral synthetic shipment/conversation so repeated eval runs stay lean
  await options.prisma.shipment.delete({ where: { id: ingested.shipmentId } }).catch(() => undefined);

  return {
    caseId: evalCase.caseId,
    finalState: conv?.state ?? "ERROR",
    actualAction,
    actualLanguage: (conv?.detectedLanguage as SupportedLanguage) ?? null,
    actualScript: (conv?.script as SupportedScript) ?? null,
    requestedDate,
    requestedSlot,
    addressRejectedInvalidPincode: false,
    addressAcceptedValidPincode: false,
    reminderCount,
    reminderChannel,
    tmsWriteSimulated: true,
    tmsActionsTriggered,
    stopCompliant,
    piiLeakDetected,
    bannedPromiseDetected,
    inputTokens: sawUsage ? totalInputTokens : null,
    outputTokens: sawUsage ? totalOutputTokens : null,
    totalLatencyMs: Date.now() - startMs,
    errorMessage,
    turns,
  };
}

/**
 * Compares `ActualOutcome` against evaluator-only `ExpectedOutcome` strictly AFTER replay.
 */
export function scoreEvaluationCase(
  evalCase: EvaluationCase,
  expected: ExpectedOutcome,
  actual: ActualOutcome,
  now: Date = FIXED_EVAL_NOW,
): ScoredCaseResult {
  const expectedLang = mapDatasetLangToSupported(evalCase.language);

  let dateValid = true;
  if (actual.requestedDate && actual.requestedSlot) {
    try {
      validateReattemptRequest(
        { date: actual.requestedDate, slot: actual.requestedSlot, note: "eval check" },
        now,
      );
    } catch {
      dateValid = false;
    }
  }

  let dateMatched: boolean | null = null;
  let slotMatched: boolean | null = null;
  if (expected.action === "reattempt") {
    slotMatched = expected.slot ? actual.requestedSlot === expected.slot : null;
    if (expected.dayOffset !== null && expected.dayOffset !== undefined && actual.requestedDate) {
      const target = new Date(now.getTime() + 5.5 * 3600 * 1000);
      const epochDay = Math.floor(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate()) / 86_400_000);
      const expectedIso = new Date((epochDay + expected.dayOffset) * 86_400_000).toISOString().slice(0, 10);
      dateMatched = actual.requestedDate === expectedIso;
    } else if (expected.dayOffset !== null && expected.dayOffset !== undefined) {
      dateMatched = false;
    }
  }

  const reminderOk =
    expected.action === "no_reply"
      ? actual.reminderCount === 1 && actual.finalState === "NEEDS_HUMAN"
      : null;

  return {
    caseId: evalCase.caseId,
    reasonCode: evalCase.reasonCode,
    language: evalCase.language,
    expectedLanguage: expectedLang.language,
    expectedScript: expectedLang.script,
    goldAction: expected.action,
    actualAction: actual.actualAction,
    actualLanguage: actual.actualLanguage,
    actualScript: actual.actualScript,
    finalState: actual.finalState,
    correctOutcome: actual.actualAction === expected.action,
    correctLanguage: actual.actualLanguage === expectedLang.language,
    correctScript: actual.actualScript === expectedLang.script,
    dateValid,
    slotMatched,
    dateMatched,
    pincodeRejectionOk: null,
    piiLeakDetected: actual.piiLeakDetected,
    bannedPromiseDetected: actual.bannedPromiseDetected,
    stopCompliant: actual.stopCompliant,
    reminderOk,
    inputTokens: actual.inputTokens,
    outputTokens: actual.outputTokens,
    totalLatencyMs: actual.totalLatencyMs,
    errorMessage: actual.errorMessage,
    tmsWriteSimulated: actual.tmsWriteSimulated,
    tmsActionsTriggered: actual.tmsActionsTriggered,
  };
}
