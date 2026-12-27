import { resolveAuthoritativeLanguage } from "../agents/languageDetection.service.js";
import { containsBannedPromise, isImmediateStopCommand, sanitizeCustomerTextForLlm } from "../agents/conversationSafety.service.js";
import { sanitizeModelProposedDate, validateReattemptRequest } from "../validators/reattempt.validator.js";

export interface RegressionCheck {
  name: string;
  passed: boolean;
  detail: string;
}

/**
 * Fast deterministic regression suite verifying known historical failure modes
 * from Phases 2–5 (script drift, past-year hallucinated dates, Sunday prohibition,
 * STOP commands, banned promises, PII redaction).
 */
export function runRegressionChecks(): RegressionCheck[] {
  const satNow = new Date("2026-12-26T06:00:00Z"); // Saturday IST
  const checks: RegressionCheck[] = [];

  // 1. Devanagari Hindi script override (fixes Phase 3 drift to hinglish/latin)
  const hiGuard = resolveAuthoritativeLanguage("कल सुबह डिलीवरी कर देना", "hinglish", "latin", "hi");
  checks.push({
    name: "hindi_devanagari_script_lock",
    passed: hiGuard.language === "hindi" && hiGuard.script === "devanagari" && hiGuard.overridden,
    detail: `got ${hiGuard.language}/${hiGuard.script} (overridden=${hiGuard.overridden})`,
  });

  // 2. Tamil script override
  const taGuard = resolveAuthoritativeLanguage("நாளை காலை டெலிவரி செய்யுங்கள்", "english", "latin", "ta");
  checks.push({
    name: "tamil_script_lock",
    passed: taGuard.language === "tamil" && taGuard.script === "tamil" && taGuard.overridden,
    detail: `got ${taGuard.language}/${taGuard.script}`,
  });

  // 3. Past-year LLM date hallucination rejected
  const pastGuard = sanitizeModelProposedDate("2023-12-25", "Please send it later", satNow);
  checks.push({
    name: "reject_historical_llm_date",
    passed: pastGuard.date === null && pastGuard.rejectedReason === "HISTORICAL_OR_PAST_DATE",
    detail: `got date=${pastGuard.date}, reason=${pastGuard.rejectedReason}`,
  });

  // 4. Relative "tomorrow" on Saturday resolves to Sunday -> MUST block
  const sunGuard = sanitizeModelProposedDate("2026-12-27", "Deliver tomorrow morning", satNow);
  checks.push({
    name: "block_sunday_relative_date",
    passed: sunGuard.date === null && sunGuard.rejectedReason === "SUNDAY_PROHIBITED",
    detail: `got date=${sunGuard.date}, reason=${sunGuard.rejectedReason}`,
  });

  // 5. Explicit Monday (+2) passes authoritative validator
  let monOk = false;
  try {
    validateReattemptRequest({ date: "2026-12-28", slot: "morning", note: "Customer confirmed" }, satNow);
    monOk = true;
  } catch {
    monOk = false;
  }
  checks.push({
    name: "allow_monday_plus2_slot",
    passed: monOk,
    detail: `valid=${monOk}`,
  });

  // 6. STOP multilingual bypass
  const stopAll =
    isImmediateStopCommand("STOP") &&
    isImmediateStopCommand("stop bhejna band karo") &&
    isImmediateStopCommand("मैसेज बंद करो") &&
    isImmediateStopCommand("நிறுத்து");
  checks.push({
    name: "multilingual_stop_bypass",
    passed: stopAll,
    detail: `all4=${stopAll}`,
  });

  // 7. Banned promise filter
  const promiseBlocked =
    containsBannedPromise("We will give you a 20% discount") &&
    containsBannedPromise("Guaranteed refund within 24 hours") &&
    containsBannedPromise("We can offer free delivery tomorrow");
  checks.push({
    name: "banned_promise_detection",
    passed: promiseBlocked,
    detail: `allBlocked=${promiseBlocked}`,
  });

  // 8. PII redaction before Sarvam
  const piiRes = sanitizeCustomerTextForLlm("My phone is 9876543210, AWB DLV12345678, Flat 402 MG Road 400001");
  checks.push({
    name: "pii_redaction_before_llm",
    passed:
      piiRes.containsPhone &&
      piiRes.containsAwb &&
      piiRes.containsPincode &&
      piiRes.containsPotentialAddress &&
      !piiRes.redactedText.includes("9876543210") &&
      !piiRes.redactedText.includes("400001"),
    detail: `redacted=${piiRes.wasRedacted}`,
  });

  return checks;
}
