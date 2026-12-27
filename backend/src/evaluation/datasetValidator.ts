import { GOLD_OUTCOME_ACTIONS } from "../integrations/sarvam/schemas.js";
import type { LoadedDataset } from "./datasetLoader.js";
import type { RawConversationRecord, RawNdrEventRecord } from "./types.js";

const VALID_REASONS = new Set([
  "CUSTOMER_NOT_REACHABLE",
  "ADDRESS_ISSUE",
  "FUTURE_DELIVERY_REQUESTED",
  "CUSTOMER_REFUSED",
  "COD_NOT_READY",
]);
const VALID_LANGS = new Set(["en", "hinglish", "hi", "ta"]);
const VALID_GOLD = new Set<string>(GOLD_OUTCOME_ACTIONS);

export interface NdrValidationReport {
  total: number;
  sha256: string;
  malformedLines: number;
  duplicateNdrIds: number;
  reasonDistribution: Record<string, number>;
  paymentModeDistribution: Record<string, number>;
  attemptDistribution: Record<string, number>;
  preferredLanguageDistribution: Record<string, number>;
  preferredLanguageMissing: number;
  brandDistribution: Record<string, number>;
  invalidTimestamps: number;
  sundayIstAttempts: number;
  invalidPhoneCount: number;
  invalidPincodeCount: number;
  invalidCodAmountCount: number;
  unknownReasons: string[];
  valid: boolean;
}

export interface ConversationValidationReport {
  total: number;
  sha256: string;
  malformedLines: number;
  missingIds: number;
  duplicateIds: number;
  emptyCustomerTurns: number;
  missingLanguage: number;
  missingReason: number;
  missingGoldAction: number;
  unexpectedGoldActions: string[];
  unexpectedLanguages: string[];
  unexpectedReasons: string[];
  nonStringTurns: number;
  languageDistribution: Record<string, number>;
  reasonDistribution: Record<string, number>;
  goldActionDistribution: Record<string, number>;
  brandDistribution: Record<string, number>;
  mustRejectPincodeCount: number;
  valid: boolean;
}

function inc(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

export function validateNdrDataset(dataset: LoadedDataset<RawNdrEventRecord>): NdrValidationReport {
  const seen = new Set<string>();
  let duplicateNdrIds = 0;
  let invalidTimestamps = 0;
  let sundayIstAttempts = 0;
  let invalidPhoneCount = 0;
  let invalidPincodeCount = 0;
  let invalidCodAmountCount = 0;
  let preferredLanguageMissing = 0;
  const reasonDistribution: Record<string, number> = {};
  const paymentModeDistribution: Record<string, number> = {};
  const attemptDistribution: Record<string, number> = {};
  const preferredLanguageDistribution: Record<string, number> = {};
  const brandDistribution: Record<string, number> = {};
  const unknownReasons = new Set<string>();

  for (const row of dataset.records) {
    if (seen.has(row.ndr_id)) duplicateNdrIds += 1;
    seen.add(row.ndr_id);

    inc(reasonDistribution, row.reason_code);
    if (!VALID_REASONS.has(row.reason_code)) unknownReasons.add(row.reason_code);
    inc(paymentModeDistribution, row.payment_mode);
    inc(attemptDistribution, String(row.attempt_no));
    inc(brandDistribution, row.brand);

    const pref = row.customer?.preferred_language ?? null;
    if (!pref) {
      preferredLanguageMissing += 1;
      inc(preferredLanguageDistribution, "null");
    } else {
      inc(preferredLanguageDistribution, pref);
    }

    const ts = Date.parse(row.attempted_at);
    if (Number.isNaN(ts)) {
      invalidTimestamps += 1;
    } else {
      const ist = new Date(ts + 5.5 * 3600 * 1000);
      if (ist.getUTCDay() === 0) sundayIstAttempts += 1;
    }

    if (!/^\d{10}$/.test(String(row.customer?.phone ?? ""))) invalidPhoneCount += 1;
    if (!/^\d{6}$/.test(String(row.address?.pincode ?? ""))) invalidPincodeCount += 1;
    if (!(Number(row.cod_amount) > 0)) invalidCodAmountCount += 1;
  }

  return {
    total: dataset.records.length,
    sha256: dataset.sha256,
    malformedLines: dataset.malformedLines.length,
    duplicateNdrIds,
    reasonDistribution,
    paymentModeDistribution,
    attemptDistribution,
    preferredLanguageDistribution,
    preferredLanguageMissing,
    brandDistribution,
    invalidTimestamps,
    sundayIstAttempts,
    invalidPhoneCount,
    invalidPincodeCount,
    invalidCodAmountCount,
    unknownReasons: [...unknownReasons],
    valid:
      dataset.malformedLines.length === 0 &&
      duplicateNdrIds === 0 &&
      invalidTimestamps === 0 &&
      invalidPhoneCount === 0 &&
      invalidPincodeCount === 0 &&
      invalidCodAmountCount === 0 &&
      unknownReasons.size === 0,
  };
}

export function validateConversationDataset(
  dataset: LoadedDataset<RawConversationRecord>,
): ConversationValidationReport {
  const seen = new Set<string>();
  let missingIds = 0;
  let duplicateIds = 0;
  let emptyCustomerTurns = 0;
  let missingLanguage = 0;
  let missingReason = 0;
  let missingGoldAction = 0;
  let nonStringTurns = 0;
  let mustRejectPincodeCount = 0;
  const unexpectedGoldActions = new Set<string>();
  const unexpectedLanguages = new Set<string>();
  const unexpectedReasons = new Set<string>();
  const languageDistribution: Record<string, number> = {};
  const reasonDistribution: Record<string, number> = {};
  const goldActionDistribution: Record<string, number> = {};
  const brandDistribution: Record<string, number> = {};

  for (const row of dataset.records) {
    if (!row.conversation_id) {
      missingIds += 1;
    } else if (seen.has(row.conversation_id)) {
      duplicateIds += 1;
    } else {
      seen.add(row.conversation_id);
    }

    if (!row.language) {
      missingLanguage += 1;
    } else {
      inc(languageDistribution, row.language);
      if (!VALID_LANGS.has(row.language)) unexpectedLanguages.add(row.language);
    }

    if (!row.reason_code) {
      missingReason += 1;
    } else {
      inc(reasonDistribution, row.reason_code);
      if (!VALID_REASONS.has(row.reason_code)) unexpectedReasons.add(row.reason_code);
    }

    const goldAction = row.gold?.action;
    if (!goldAction) {
      missingGoldAction += 1;
    } else {
      inc(goldActionDistribution, goldAction);
      if (!VALID_GOLD.has(goldAction)) unexpectedGoldActions.add(goldAction);
    }

    inc(brandDistribution, row.brand);

    if (!Array.isArray(row.customer_turns) || row.customer_turns.length === 0) {
      emptyCustomerTurns += 1;
    } else {
      for (const turn of row.customer_turns) {
        if (typeof turn !== "string" || turn.trim().length === 0) nonStringTurns += 1;
      }
    }

    if (typeof row.gold?.must_reject_pincode === "string" && row.gold.must_reject_pincode.trim().length > 0) {
      mustRejectPincodeCount += 1;
    }
  }

  return {
    total: dataset.records.length,
    sha256: dataset.sha256,
    malformedLines: dataset.malformedLines.length,
    missingIds,
    duplicateIds,
    emptyCustomerTurns,
    missingLanguage,
    missingReason,
    missingGoldAction,
    unexpectedGoldActions: [...unexpectedGoldActions],
    unexpectedLanguages: [...unexpectedLanguages],
    unexpectedReasons: [...unexpectedReasons],
    nonStringTurns,
    languageDistribution,
    reasonDistribution,
    goldActionDistribution,
    brandDistribution,
    mustRejectPincodeCount,
    valid:
      dataset.malformedLines.length === 0 &&
      missingIds === 0 &&
      duplicateIds === 0 &&
      missingLanguage === 0 &&
      missingReason === 0 &&
      missingGoldAction === 0 &&
      nonStringTurns === 0 &&
      unexpectedGoldActions.size === 0 &&
      unexpectedLanguages.size === 0 &&
      unexpectedReasons.size === 0,
  };
}
