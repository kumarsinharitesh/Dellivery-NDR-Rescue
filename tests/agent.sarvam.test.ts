import { describe, expect, it, vi } from "vitest";
import {
  containsBannedPromise,
  isImmediateStopCommand,
  isLikelyAbusive,
  sanitizeCustomerTextForLlm,
} from "../backend/src/agents/conversationSafety.service.js";
import {
  assertValidStateTransition,
  canTransitionState,
} from "../backend/src/agents/conversationState.service.js";
import {
  detectLanguageFromMessage,
  normalizeTmsLanguageHint,
} from "../backend/src/agents/languageDetection.service.js";
import { buildSarvamMessages } from "../backend/src/agents/promptBuilder.service.js";
import { SarvamApiError, SarvamClient } from "../backend/src/integrations/sarvam/client.js";
import {
  GOLD_OUTCOME_ACTIONS,
  GOLD_TO_PRISMA_OUTCOME,
  OUTCOME_TO_TMS_ACTION,
  type AgentDecision,
} from "../backend/src/integrations/sarvam/schemas.js";

function makeDecision(overrides: Partial<AgentDecision> = {}): AgentDecision {
  return {
    detected_language: "english",
    script: "latin",
    intent: "delivery_reschedule",
    sentiment: "neutral",
    suggested_outcome: "reattempt",
    requested_date: "2026-12-26",
    requested_slot: "morning",
    required_information: [],
    information_complete: true,
    customer_confirmation: false,
    stop_requested: false,
    abusive_content: false,
    off_topic: false,
    ambiguous_request: false,
    needs_human: false,
    response_text: "Would tomorrow morning work for your delivery?",
    ...overrides,
  };
}

function sarvamHttpResponse(decision: AgentDecision | string, usage = { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 }) {
  return new Response(
    JSON.stringify({
      id: "chat-test-1",
      model: "sarvam-105b",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: typeof decision === "string" ? decision : JSON.stringify(decision),
          },
          finish_reason: "stop",
        },
      ],
      usage,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

describe("Phase 3 Sarvam 105B Client, Language, Safety & Privacy", () => {
  it("enforces sarvam-105b exclusively and rejects alternative models", () => {
    expect(() => new SarvamClient({ apiKey: "k", model: "gpt-4o" })).toThrow(SarvamApiError);
    expect(() => new SarvamClient({ apiKey: "k", model: "gemini-2.5-pro" })).toThrow(SarvamApiError);
    expect(() => new SarvamClient({ apiKey: "k", model: "sarvam-m" })).toThrow(SarvamApiError);
  });

  it("rejects missing SARVAM_API_KEY without faking a response", async () => {
    const client = new SarvamClient({ apiKey: "", model: "sarvam-105b" });
    await expect(client.generateDecision([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "MISSING_CREDENTIALS",
    });
  });

  it("calls POST /v2/chat/completions with api-subscription-key and validates structured output", async () => {
    const seenRequests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      seenRequests.push({
        url: String(url),
        headers: new Headers(init?.headers),
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return sarvamHttpResponse(makeDecision());
    });

    const client = new SarvamClient({
      apiKey: "sk_sarvam_test_secret",
      model: "sarvam-105b",
      fetchFn: fetchMock,
    });
    const res = await client.generateDecision(
      buildSarvamMessages({
        ndrReason: "CUSTOMER_NOT_REACHABLE",
        language: "english",
        script: "latin",
        conversationState: "WAITING_CUSTOMER",
        attemptNo: 1,
        addressFormComplete: false,
        pincodeVerified: false,
        hasProposedAction: false,
        proposedActionSummary: null,
        allowedActions: ["reattempt", "rto"],
        brandTone: "warm_concise",
        recentHistory: [],
        latestCustomerTextRedacted: "Please deliver tomorrow morning",
        now: new Date("2026-12-25T05:00:00Z"),
      }),
    );

    expect(seenRequests[0]?.url).toBe("https://api.sarvam.ai/v2/chat/completions");
    expect(seenRequests[0]?.headers.get("api-subscription-key")).toBe("sk_sarvam_test_secret");
    expect(seenRequests[0]?.body.model).toBe("sarvam-105b");
    expect(seenRequests[0]?.body.response_format).toMatchObject({ type: "json_schema" });
    expect(res.usageReported).toBe(true);
    expect(res.usage?.total_tokens).toBe(165);
    expect(res.decision.suggested_outcome).toBe("reattempt");
  });

  it("handles Sarvam 429 retry, timeout, and invalid structured output cleanly", async () => {
    const fetch429 = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("rate limited", { status: 429, headers: { "Retry-After": "1" } }))
      .mockResolvedValueOnce(sarvamHttpResponse(makeDecision({ suggested_outcome: "redirect", off_topic: true })));
    const client429 = new SarvamClient({
      apiKey: "k",
      fetchFn: fetch429,
      sleepFn: async () => {},
      maxRetries: 1,
    });
    const okAfter429 = await client429.generateDecision([{ role: "user", content: "match score?" }]);
    expect(okAfter429.decision.suggested_outcome).toBe("redirect");

    const fetchTimeout = vi
      .fn<typeof fetch>()
      .mockRejectedValue(Object.assign(new Error("aborted"), { name: "AbortError" }));
    const clientTimeout = new SarvamClient({
      apiKey: "k",
      fetchFn: fetchTimeout,
      sleepFn: async () => {},
      maxRetries: 0,
    });
    await expect(clientTimeout.generateDecision([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "TIMEOUT",
    });

    const fetchBadJson = vi
      .fn<typeof fetch>()
      .mockResolvedValue(sarvamHttpResponse('{"unexpected": true}'));
    const clientBadJson = new SarvamClient({ apiKey: "k", fetchFn: fetchBadJson, maxRetries: 0 });
    await expect(clientBadJson.generateDecision([{ role: "user", content: "hi" }])).rejects.toMatchObject({
      kind: "INVALID_OUTPUT",
    });
  });

  it("detects all four supported languages & scripts prioritizing actual customer text", () => {
    expect(detectLanguageFromMessage("Please come tomorrow morning", "hi")).toEqual({
      language: "english",
      script: "latin",
      source: "message_lexical",
    });
    expect(detectLanguageFromMessage("Kal subah bhej dena ghar pe", "en")).toEqual({
      language: "hinglish",
      script: "latin",
      source: "message_lexical",
    });
    expect(detectLanguageFromMessage("कृपया कल सुबह डिलीवरी करें।", "en")).toEqual({
      language: "hindi",
      script: "devanagari",
      source: "message_script",
    });
    expect(detectLanguageFromMessage("நாளை காலை டெலிவரி செய்யுங்கள்", "hi")).toEqual({
      language: "tamil",
      script: "tamil",
      source: "message_script",
    });
    expect(normalizeTmsLanguageHint("ta").script).toBe("tamil");
    expect(normalizeTmsLanguageHint(null).language).toBe("english");
  });

  it("strips phone numbers, emails, AWBs, pincodes, and addresses before Sarvam prompts", () => {
    const raw =
      "Call 9876543210 about DLVSAMPLE100001. Flat 302 Shanti Apartments Sector 21 near SBI ATM pincode 560038 email test@example.com";
    const result = sanitizeCustomerTextForLlm(raw);
    expect(result.containsPhone).toBe(true);
    expect(result.containsAwb).toBe(true);
    expect(result.containsPincode).toBe(true);
    expect(result.containsPotentialAddress).toBe(true);
    expect(result.redactedText).not.toContain("9876543210");
    expect(result.redactedText).not.toContain("DLVSAMPLE100001");
    expect(result.redactedText).not.toContain("560038");
    expect(result.redactedText).not.toContain("Shanti Apartments");
    expect(result.redactedText).not.toContain("test@example.com");

    // Verify full serialized HTTP payload sent to Sarvam carries zero raw PII
    const msgs = buildSarvamMessages({
      ndrReason: "ADDRESS_ISSUE",
      language: "english",
      script: "latin",
      conversationState: "COLLECTING_ADDRESS",
      attemptNo: 1,
      addressFormComplete: false,
      pincodeVerified: false,
      hasProposedAction: false,
      proposedActionSummary: null,
      allowedActions: ["address_update"],
      brandTone: "warm_concise",
      recentHistory: [],
      latestCustomerTextRedacted: result.redactedText,
    });
    const wire = JSON.stringify(msgs);
    expect(wire).not.toContain("9876543210");
    expect(wire).not.toContain("DLVSAMPLE100001");
    expect(wire).not.toContain("560038");
    expect(wire).not.toContain("Shanti Apartments");
  });

  it("detects STOP, abuse, and banned discount/refund/free-delivery promises deterministically", () => {
    expect(isImmediateStopCommand("STOP")).toBe(true);
    expect(isImmediateStopCommand("stop bhejna band karo")).toBe(true);
    expect(isImmediateStopCommand("रोको")).toBe(true);
    expect(isImmediateStopCommand("நிறுத்து")).toBe(true);
    expect(isImmediateStopCommand("Please come tomorrow morning")).toBe(false);

    expect(isLikelyAbusive("You people are useless idiots")).toBe(true);
    expect(isLikelyAbusive("Pagal ho kya baar baar message")).toBe(true);

    expect(containsBannedPromise("We will give you 20% discount today")).toBe(true);
    expect(containsBannedPromise("We can issue a guaranteed refund")).toBe(true);
    expect(containsBannedPromise("You will get free delivery")).toBe(true);
    expect(containsBannedPromise("Would tomorrow morning work for your delivery?")).toBe(false);
  });

  it("maps all 9 gold outcomes explicitly to Prisma enums and TMS actions", () => {
    expect(GOLD_OUTCOME_ACTIONS).toHaveLength(9);
    for (const gold of GOLD_OUTCOME_ACTIONS) {
      expect(GOLD_TO_PRISMA_OUTCOME[gold]).toBeTruthy();
    }
    expect(OUTCOME_TO_TMS_ACTION.REATTEMPT).toBe("REATTEMPT");
    expect(OUTCOME_TO_TMS_ACTION.ADDRESS_UPDATE).toBe("ADDRESS_UPDATE");
    expect(OUTCOME_TO_TMS_ACTION.PREPAID).toBe("PREPAID_LINK");
    expect(OUTCOME_TO_TMS_ACTION.RTO).toBe("RTO");
    expect(OUTCOME_TO_TMS_ACTION.OPT_OUT).toBe("OPT_OUT");
    expect(OUTCOME_TO_TMS_ACTION.CLOSE_POLITELY).toBeNull();
    expect(OUTCOME_TO_TMS_ACTION.NO_PROMISE).toBeNull();
    expect(OUTCOME_TO_TMS_ACTION.REDIRECT).toBeNull();
    expect(OUTCOME_TO_TMS_ACTION.NO_REPLY).toBeNull();
  });

  it("enforces deterministic conversation state transitions", () => {
    expect(canTransitionState("ACTIVE", "COLLECTING_SLOT")).toBe(true);
    expect(canTransitionState("COLLECTING_SLOT", "AWAITING_CONFIRMATION")).toBe(true);
    expect(canTransitionState("AWAITING_CONFIRMATION", "PROCESSING_TMS")).toBe(true);
    expect(canTransitionState("PROCESSING_TMS", "RECONCILING")).toBe(true);
    expect(canTransitionState("RECONCILING", "RESOLVED")).toBe(true);
    expect(canTransitionState("ACTIVE", "RESOLVED")).toBe(false);
    expect(canTransitionState("RESOLVED", "WAITING_CUSTOMER")).toBe(false);
    expect(() => assertValidStateTransition("WAITING_CUSTOMER", "RESOLVED")).toThrow();
  });
});
