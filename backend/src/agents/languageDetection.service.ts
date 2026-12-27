import type { SupportedLanguage, SupportedScript } from "../integrations/sarvam/schemas.js";

export interface LanguageHint {
  language: SupportedLanguage;
  script: SupportedScript;
  source: "message_script" | "message_lexical" | "tms_hint" | "default";
}

const DEVANAGARI_REGEX = /[\u0900-\u097F]/;
const TAMIL_REGEX = /[\u0B80-\u0BFF]/;

const HINGLISH_MARKERS =
  /\b(haan|nahi|nahin|kal|parso|subah|dopahar|shaam|ghar|bhej|dena|karo|karna|chahiye|mera|meri|paise|cash|abhi|theek|sahi|galat|batao|aana|mat|bhejo|mera|band|kar|le|lunga|dedo|dijiye|kya|hai|hoon|tha|thi|paas|wapas|order hi)\b/i;

export function normalizeTmsLanguageHint(raw: string | null | undefined): LanguageHint {
  if (!raw) return { language: "english", script: "latin", source: "default" };
  const lowered = raw.trim().toLowerCase();
  if (lowered === "hi" || lowered === "hindi") {
    return { language: "hindi", script: "devanagari", source: "tms_hint" };
  }
  if (lowered === "ta" || lowered === "tamil") {
    return { language: "tamil", script: "tamil", source: "tms_hint" };
  }
  if (lowered === "hinglish") {
    return { language: "hinglish", script: "latin", source: "tms_hint" };
  }
  return { language: "english", script: "latin", source: "tms_hint" };
}

/**
 * Customer message script/language always takes precedence over a stale TMS hint.
 * Preserves script identity (never converts Hinglish → Devanagari or Tamil → Roman).
 */
export function detectLanguageFromMessage(
  text: string,
  tmsPreferredLanguage?: string | null,
): LanguageHint {
  const trimmed = text.trim();
  if (!trimmed) return normalizeTmsLanguageHint(tmsPreferredLanguage);

  if (TAMIL_REGEX.test(trimmed)) {
    return { language: "tamil", script: "tamil", source: "message_script" };
  }
  if (DEVANAGARI_REGEX.test(trimmed)) {
    return { language: "hindi", script: "devanagari", source: "message_script" };
  }
  if (HINGLISH_MARKERS.test(trimmed)) {
    return { language: "hinglish", script: "latin", source: "message_lexical" };
  }
  return { language: "english", script: "latin", source: "message_lexical" };
}

/**
 * Deterministic script guard overriding drifted LLM language/script labels.
 * Fixes Phase 3 live finding where Devanagari Hindi was misclassified as Hinglish/Latin.
 */
export function resolveAuthoritativeLanguage(
  customerText: string,
  modelLanguage: SupportedLanguage,
  modelScript: SupportedScript,
  tmsPreferredLanguage?: string | null,
): { language: SupportedLanguage; script: SupportedScript; overridden: boolean } {
  if (TAMIL_REGEX.test(customerText)) {
    const overridden = modelLanguage !== "tamil" || modelScript !== "tamil";
    return { language: "tamil", script: "tamil", overridden };
  }
  if (DEVANAGARI_REGEX.test(customerText)) {
    const overridden = modelLanguage !== "hindi" || modelScript !== "devanagari";
    return { language: "hindi", script: "devanagari", overridden };
  }
  const detected = detectLanguageFromMessage(customerText, tmsPreferredLanguage);
  if (detected.source === "message_lexical" && detected.language === "hinglish") {
    const overridden = modelLanguage !== "hinglish" || modelScript !== "latin";
    return { language: "hinglish", script: "latin", overridden };
  }
  // Never allow Latin input to drift into Devanagari or Tamil script
  if (modelScript !== "latin") {
    return { language: detected.language, script: "latin", overridden: true };
  }
  return { language: modelLanguage, script: "latin", overridden: false };
}
