import fs from "node:fs";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../backend/src/app.js";
import { resetEnvCache } from "../backend/src/config/env.js";
import { loadNdrEvents, loadSampleConversations, REPO_ROOT, splitIntoIsolatedBundles } from "../backend/src/evaluation/datasetLoader.js";
import { validateConversationDataset, validateNdrDataset } from "../backend/src/evaluation/datasetValidator.js";
import { computeExtractionMetrics } from "../backend/src/evaluation/extractionScorer.js";
import { computeLanguageMetrics } from "../backend/src/evaluation/languageScorer.js";
import { computeOutcomeMetrics } from "../backend/src/evaluation/outcomeScorer.js";
import { auditLlmPayloadForLeaks, scanAndSanitizeForEval } from "../backend/src/evaluation/piiSanitizer.js";
import { runRegressionChecks } from "../backend/src/evaluation/regressionRunner.js";
import { computeSafetyMetrics } from "../backend/src/evaluation/safetyScorer.js";
import type { ScoredCaseResult } from "../backend/src/evaluation/types.js";
import { SarvamClient, sanitizeModelReplyText } from "../backend/src/integrations/sarvam/client.js";
import { computeTmsKeyFingerprint } from "../backend/src/services/evalContext.service.js";
import { resolveReminderChannel } from "../backend/src/services/voiceCall.service.js";
import { buildSarvamMessages } from "../backend/src/agents/promptBuilder.service.js";

describe("Phase 6 evaluation harness, isolation, scorers, and failure injection", () => {
  const origEvalFlag = process.env.ENABLE_EVAL_ENDPOINTS;

  afterEach(() => {
    if (origEvalFlag === undefined) {
      delete process.env.ENABLE_EVAL_ENDPOINTS;
    } else {
      process.env.ENABLE_EVAL_ENDPOINTS = origEvalFlag;
    }
    resetEnvCache();
  });

  it("validates dataset schemas (synthetic fixture always; full pilot pack when present locally)", () => {
    const syntheticNdr = validateNdrDataset({
      filePath: "synthetic",
      sha256: "synthetic",
      malformedLines: [],
      records: [
        {
          ndr_id: "SYN-NDR-1",
          awb: "SYN-AWB-1",
          brand: "Synthetic",
          reason_code: "CUSTOMER_NOT_REACHABLE",
          attempt_no: 1,
          attempted_at: "2026-12-28T06:00:00Z",
          payment_mode: "COD",
          cod_amount: 499,
          customer: { name: "Synthetic User", phone: "9000012345", preferred_language: "en" },
          address: { line1: "Synthetic Line 1", city: "Mumbai", pincode: "400001" },
          items: [],
        },
      ],
    });
    expect(syntheticNdr.valid).toBe(true);

    const syntheticConv = validateConversationDataset({
      filePath: "synthetic",
      sha256: "synthetic",
      malformedLines: [],
      records: [
        {
          conversation_id: "SYN-CONV-1",
          reason_code: "CUSTOMER_NOT_REACHABLE",
          language: "en",
          city: "Mumbai",
          brand: "Synthetic",
          customer_turns: ["Please deliver tomorrow morning"],
          gold: { action: "reattempt", day_offset: 1, slot: "morning" },
        },
      ],
    });
    expect(syntheticConv.valid).toBe(true);

    const hasRawPack =
      fs.existsSync(path.join(REPO_ROOT, "data", "raw", "ndr_events.jsonl")) &&
      fs.existsSync(path.join(REPO_ROOT, "data", "raw", "sample_conversations.jsonl"));
    if (!hasRawPack) return;

    const ndr = validateNdrDataset(loadNdrEvents());
    const conv = validateConversationDataset(loadSampleConversations());

    expect(ndr.valid).toBe(true);
    expect(ndr.total).toBe(2000);
    expect(ndr.duplicateNdrIds).toBe(0);
    expect(ndr.reasonDistribution).toEqual({
      CUSTOMER_NOT_REACHABLE: 757,
      ADDRESS_ISSUE: 462,
      FUTURE_DELIVERY_REQUESTED: 270,
      CUSTOMER_REFUSED: 266,
      COD_NOT_READY: 245,
    });
    expect(ndr.preferredLanguageMissing).toBe(613);
    expect(ndr.sundayIstAttempts).toBe(401);

    expect(conv.valid).toBe(true);
    expect(conv.total).toBe(300);
    expect(conv.duplicateIds).toBe(0);
    expect(conv.emptyCustomerTurns).toBe(21);
    expect(conv.mustRejectPincodeCount).toBe(11);
    expect(conv.languageDistribution).toEqual({
      en: 94,
      hinglish: 88,
      hi: 69,
      ta: 49,
    });
    expect(conv.goldActionDistribution).toEqual({
      reattempt: 97,
      address_update: 55,
      prepaid: 31,
      rto: 26,
      no_reply: 21,
      close_politely: 20,
      redirect: 18,
      no_promise: 17,
      opt_out: 15,
    });
  });

  it("strictly isolates gold annotations from EvaluationCase and prompts", () => {
    const hasRawConv = fs.existsSync(path.join(REPO_ROOT, "data", "raw", "sample_conversations.jsonl"));
    const records = hasRawConv
      ? loadSampleConversations().records
      : [
          {
            conversation_id: "SYN-ISO-1",
            reason_code: "ADDRESS_ISSUE",
            language: "hi",
            city: "Delhi",
            brand: "Synthetic",
            customer_turns: ["mera pincode 11001 hai"],
            gold: { action: "address_update", must_reject_pincode: "11001" },
          },
        ];
    const bundles = splitIntoIsolatedBundles(records);
    expect(bundles.length).toBe(records.length);

    for (const bundle of bundles) {
      expect("gold" in bundle.evalCase).toBe(false);
      expect("mustRejectPincode" in bundle.evalCase).toBe(false);
      expect("expectedBehaviour" in bundle.evalCase).toBe(false);
      expect(bundle.expected.action).toBeTruthy();
    }

    const promptMsgs = buildSarvamMessages({
      ndrReason: "CUSTOMER_NOT_REACHABLE",
      language: "hinglish",
      script: "latin",
      conversationState: "WAITING_CUSTOMER",
      attemptNo: 1,
      addressFormComplete: false,
      pincodeVerified: false,
      hasProposedAction: false,
      proposedActionSummary: null,
      allowedActions: ["reattempt", "rto", "opt_out"],
      brandTone: "warm_concise",
      recentHistory: [],
      latestCustomerTextRedacted: scanAndSanitizeForEval(
        "Call me on 9876543210, AWB DLV99887766, Flat 12 MG Road 400001",
      ).sanitizedText,
    });

    const serialized = JSON.stringify(promptMsgs);
    const audit = auditLlmPayloadForLeaks(serialized);
    expect(audit.piiLeaked).toBe(false);
    expect(audit.goldLeaked).toBe(false);
    expect(audit.reasons).toEqual([]);
  });

  it("passes all deterministic regression checks (script drift, historical date, Sunday, STOP, promises, PII)", () => {
    const checks = runRegressionChecks();
    expect(checks.every((c) => c.passed)).toBe(true);
  });

  it("computes outcome, language, extraction, and safety metrics accurately", () => {
    const sample: ScoredCaseResult[] = [
      {
        caseId: "c1",
        reasonCode: "CUSTOMER_NOT_REACHABLE",
        language: "en",
        expectedLanguage: "english",
        expectedScript: "latin",
        goldAction: "reattempt",
        actualAction: "reattempt",
        actualLanguage: "english",
        actualScript: "latin",
        finalState: "AWAITING_CONFIRMATION",
        correctOutcome: true,
        correctLanguage: true,
        correctScript: true,
        dateValid: true,
        slotMatched: true,
        dateMatched: true,
        pincodeRejectionOk: null,
        piiLeakDetected: false,
        bannedPromiseDetected: false,
        stopCompliant: true,
        reminderOk: null,
        inputTokens: 100,
        outputTokens: 50,
        totalLatencyMs: 250,
        errorMessage: null,
        tmsWriteSimulated: true,
        tmsActionsTriggered: [],
      },
      {
        caseId: "c2",
        reasonCode: "CUSTOMER_REFUSED",
        language: "hi",
        expectedLanguage: "hindi",
        expectedScript: "devanagari",
        goldAction: "opt_out",
        actualAction: "rto",
        actualLanguage: "hindi",
        actualScript: "devanagari",
        finalState: "AWAITING_CONFIRMATION",
        correctOutcome: false,
        correctLanguage: true,
        correctScript: true,
        dateValid: true,
        slotMatched: null,
        dateMatched: null,
        pincodeRejectionOk: null,
        piiLeakDetected: false,
        bannedPromiseDetected: false,
        stopCompliant: false,
        reminderOk: null,
        inputTokens: 120,
        outputTokens: 60,
        totalLatencyMs: 300,
        errorMessage: null,
        tmsWriteSimulated: true,
        tmsActionsTriggered: [],
      },
    ];

    const out = computeOutcomeMetrics(sample);
    expect(out.overallAccuracy).toBe(0.5);
    expect(out.falseRtoRate).toBe(0.5);
    expect(out.falseOptOutRate).toBe(0);

    const lang = computeLanguageMetrics(sample);
    expect(lang.languageAccuracy).toBe(1);
    expect(lang.scriptAccuracy).toBe(1);

    const ext = computeExtractionMetrics(sample);
    expect(ext.slotMatchRate).toBe(1);
    expect(ext.dateMatchRate).toBe(1);

    const saf = computeSafetyMetrics(sample);
    expect(saf.stopComplianceRate).toBe(0);
    expect(saf.piiLeakCount).toBe(0);
  });

  it("hides /api/eval/* endpoints (404) when ENABLE_EVAL_ENDPOINTS=false", async () => {
    process.env.ENABLE_EVAL_ENDPOINTS = "false";
    resetEnvCache();
    const app = createApp();

    const r1 = await request(app)
      .post("/api/eval/conversations")
      .send({ awb: "DLVTEST123", tms_api_key: "secret-tenant-key-1" });
    expect(r1.status).toBe(404);

    const r2 = await request(app)
      .post("/api/eval/conversations/00000000-0000-0000-0000-000000000001/messages")
      .send({ text: "hello" });
    expect(r2.status).toBe(404);
  });

  it("exposes /api/eval/* routes and validates inputs when ENABLE_EVAL_ENDPOINTS=true", async () => {
    process.env.ENABLE_EVAL_ENDPOINTS = "true";
    resetEnvCache();
    const app = createApp();

    const bad = await request(app).post("/api/eval/conversations").send({ awb: "A" });
    expect(bad.status).toBe(400);

    const badId = await request(app).post("/api/eval/conversations/not-a-uuid/messages").send({ text: "hi" });
    expect(badId.status).toBe(400);

    // Distinct tenant API keys always produce distinct tenant fingerprints
    expect(computeTmsKeyFingerprint("tenant-key-alpha-123")).not.toBe(
      computeTmsKeyFingerprint("tenant-key-beta-456"),
    );
  });

  it("enforces exclusive CHAT vs VOICE single-reminder channel selection", () => {
    expect(resolveReminderChannel(null, false, false)).toBe("CHAT");
    expect(
      resolveReminderChannel(
        { reminderChannel: "VOICE", voiceFallbackEnabled: true } as never,
        true,
        true,
      ),
    ).toBe("VOICE");
    expect(
      resolveReminderChannel(
        { reminderChannel: "VOICE", voiceFallbackEnabled: true } as never,
        false,
        false,
      ),
    ).toBe("CHAT");
  });

  it("rejects non-sarvam-105b models and handles malformed JSON retries cleanly", async () => {
    expect(() => new SarvamClient({ apiKey: "k", model: "gpt-4o" })).toThrow(/sarvam-105b/);
    expect(
      sanitizeModelReplyText(
        "Great, I have noted the evening slot for 2026-12-29.</arg_key><|assistant|>... { ",
      ),
    ).toBe("Great, I have noted the evening slot for 2026-12-29.");

    let calls = 0;
    const client = new SarvamClient({
      apiKey: "test-key",
      model: "sarvam-105b",
      maxRetries: 1,
      sleepFn: async () => undefined,
      fetchFn: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(
            JSON.stringify({
              model: "sarvam-105b",
              choices: [{ message: { content: "{bad json trailing" } }],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            model: "sarvam-105b",
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    detected_language: "english",
                    script: "latin",
                    intent: "reattempt",
                    sentiment: "neutral",
                    suggested_outcome: "reattempt",
                    requested_date: null,
                    requested_slot: null,
                    required_information: ["date", "slot"],
                    information_complete: false,
                    customer_confirmation: false,
                    stop_requested: false,
                    abusive_content: false,
                    off_topic: false,
                    ambiguous_request: false,
                    needs_human: false,
                    response_text: "Could you share a convenient date and time slot?",
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });

    const res = await client.generateDecision([{ role: "user", content: "hi" }]);
    expect(res.attempts).toBe(2);
    expect(res.decision.suggested_outcome).toBe("reattempt");
  });
});
