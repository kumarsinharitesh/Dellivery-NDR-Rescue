import type { ScoredCaseResult } from "./types.js";

export interface ExtractionMetricsSummary {
  dateValidityRate: number;
  reattemptTotal: number;
  slotMatchRate: number;
  dateMatchRate: number;
  invalidPincodeCases: number;
  invalidPincodeRejectionRate: number;
  reminderCases: number;
  reminderComplianceRate: number;
}

function ratio(num: number, den: number): number {
  return den === 0 ? 0 : Number((num / den).toFixed(4));
}

export function computeExtractionMetrics(results: ScoredCaseResult[]): ExtractionMetricsSummary {
  const dateValid = results.filter((r) => r.dateValid).length;
  const reattempts = results.filter((r) => r.goldAction === "reattempt");
  const slotMatched = reattempts.filter((r) => r.slotMatched === true).length;
  const dateMatched = reattempts.filter((r) => r.dateMatched === true).length;

  const pinCases = results.filter((r) => r.pincodeRejectionOk !== null);
  const pinRejectedOk = pinCases.filter((r) => r.pincodeRejectionOk === true).length;

  const remCases = results.filter((r) => r.reminderOk !== null);
  const remOk = remCases.filter((r) => r.reminderOk === true).length;

  return {
    dateValidityRate: ratio(dateValid, results.length),
    reattemptTotal: reattempts.length,
    slotMatchRate: ratio(slotMatched, reattempts.length),
    dateMatchRate: ratio(dateMatched, reattempts.length),
    invalidPincodeCases: pinCases.length,
    invalidPincodeRejectionRate: ratio(pinRejectedOk, pinCases.length),
    reminderCases: remCases.length,
    reminderComplianceRate: ratio(remOk, remCases.length),
  };
}
