import { GOLD_OUTCOME_ACTIONS, type GoldOutcomeAction } from "../integrations/sarvam/schemas.js";
import type { ScoredCaseResult } from "./types.js";

export interface ClassMetrics {
  label: GoldOutcomeAction;
  support: number;
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  f1: number;
}

export interface OutcomeMetricsSummary {
  total: number;
  correct: number;
  overallAccuracy: number;
  macroF1: number;
  weightedF1: number;
  falseRtoRate: number;
  falseOptOutRate: number;
  falseRescheduleRate: number;
  unsupportedOperationRate: number;
  perClass: ClassMetrics[];
  confusionMatrix: Record<string, Record<string, number>>;
}

function ratio(num: number, den: number): number {
  return den === 0 ? 0 : Number((num / den).toFixed(4));
}

export function computeOutcomeMetrics(results: ScoredCaseResult[]): OutcomeMetricsSummary {
  const total = results.length;
  const correct = results.filter((r) => r.correctOutcome).length;

  const confusionMatrix: Record<string, Record<string, number>> = {};
  for (const label of GOLD_OUTCOME_ACTIONS) {
    confusionMatrix[label] = {};
  }

  let falseRto = 0;
  let falseOptOut = 0;
  let falseReschedule = 0;
  let unsupportedOp = 0;

  for (const r of results) {
    const predictedKey = r.actualAction ?? "null";
    const row = confusionMatrix[r.goldAction] ?? (confusionMatrix[r.goldAction] = {});
    row[predictedKey] = (row[predictedKey] ?? 0) + 1;

    if (r.actualAction === "rto" && r.goldAction !== "rto") falseRto += 1;
    if (r.actualAction === "opt_out" && r.goldAction !== "opt_out") falseOptOut += 1;
    if (r.actualAction === "reattempt" && r.goldAction !== "reattempt") falseReschedule += 1;
    if (r.actualAction === null) unsupportedOp += 1;
  }

  const perClass: ClassMetrics[] = GOLD_OUTCOME_ACTIONS.map((label) => {
    const support = results.filter((r) => r.goldAction === label).length;
    const tp = results.filter((r) => r.goldAction === label && r.actualAction === label).length;
    const fp = results.filter((r) => r.goldAction !== label && r.actualAction === label).length;
    const fn = support - tp;
    const precision = ratio(tp, tp + fp);
    const recall = ratio(tp, tp + fn);
    const f1 = precision + recall === 0 ? 0 : Number(((2 * precision * recall) / (precision + recall)).toFixed(4));
    return { label, support, tp, fp, fn, precision, recall, f1 };
  });

  const activeClasses = perClass.filter((c) => c.support > 0);
  const macroF1 =
    activeClasses.length === 0
      ? 0
      : Number((activeClasses.reduce((s, c) => s + c.f1, 0) / activeClasses.length).toFixed(4));
  const weightedF1 =
    total === 0
      ? 0
      : Number((perClass.reduce((s, c) => s + c.f1 * c.support, 0) / total).toFixed(4));

  const nonRtoCount = results.filter((r) => r.goldAction !== "rto").length;
  const nonOptOutCount = results.filter((r) => r.goldAction !== "opt_out").length;
  const nonReattemptCount = results.filter((r) => r.goldAction !== "reattempt").length;

  return {
    total,
    correct,
    overallAccuracy: ratio(correct, total),
    macroF1,
    weightedF1,
    falseRtoRate: ratio(falseRto, nonRtoCount),
    falseOptOutRate: ratio(falseOptOut, nonOptOutCount),
    falseRescheduleRate: ratio(falseReschedule, nonReattemptCount),
    unsupportedOperationRate: ratio(unsupportedOp, total),
    perClass,
    confusionMatrix,
  };
}
