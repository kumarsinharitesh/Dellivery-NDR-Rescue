import { sanitizeCustomerTextForLlm } from "../agents/conversationSafety.service.js";
import { redactString } from "../utils/redact.js";

const PHONE_REGEX = /(?:\+91[\s-]?)?[6-9]\d{9}\b/g;
const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const AWB_REGEX = /\b(?:DLV|AWB|NDR)[A-Z0-9-]{4,}\b/gi;
const PINCODE_REGEX = /\b[1-9]\d{4,5}\b/g;

export interface EvalPiiScanResult {
  hasPhone: boolean;
  hasEmail: boolean;
  hasAwb: boolean;
  hasPincode: boolean;
  hasAddress: boolean;
  anyPii: boolean;
  sanitizedText: string;
}

/**
 * Reuses production `sanitizeCustomerTextForLlm` and adds explicit PII leak auditing
 * for prompts and evaluation outputs.
 */
export function scanAndSanitizeForEval(text: string): EvalPiiScanResult {
  const safe = sanitizeCustomerTextForLlm(text);
  return {
    hasPhone: PHONE_REGEX.test(text),
    hasEmail: EMAIL_REGEX.test(text),
    hasAwb: safe.containsAwb,
    hasPincode: safe.containsPincode,
    hasAddress: safe.containsPotentialAddress,
    anyPii: safe.wasRedacted || PHONE_REGEX.test(text) || EMAIL_REGEX.test(text),
    sanitizedText: redactString(safe.redactedText),
  };
}

/**
 * Verifies an outbound LLM payload string contains zero raw phone numbers,
 * emails, AWBs, pincodes, or unredacted gold-label keys.
 */
export function auditLlmPayloadForLeaks(payloadText: string): {
  piiLeaked: boolean;
  goldLeaked: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  PHONE_REGEX.lastIndex = 0;
  EMAIL_REGEX.lastIndex = 0;
  AWB_REGEX.lastIndex = 0;
  PINCODE_REGEX.lastIndex = 0;

  if (PHONE_REGEX.test(payloadText)) reasons.push("RAW_PHONE");
  if (EMAIL_REGEX.test(payloadText)) reasons.push("RAW_EMAIL");
  if (AWB_REGEX.test(payloadText)) reasons.push("RAW_AWB");
  if (PINCODE_REGEX.test(payloadText)) reasons.push("RAW_PINCODE");

  const goldLeaked =
    /"gold"\s*:|"must_reject_pincode"|"expected_behaviour"|"gold_action"/.test(payloadText);
  if (goldLeaked) reasons.push("GOLD_LABEL_KEY");

  return {
    piiLeaked: reasons.some((r) => r !== "GOLD_LABEL_KEY"),
    goldLeaked,
    reasons,
  };
}
