import type { ScoredCaseResult } from "./types.js";

export interface LanguageMetricsSummary {
  total: number;
  languageAccuracy: number;
  scriptAccuracy: number;
  byLanguage: Record<
    string,
    {
      total: number;
      languageCorrect: number;
      scriptCorrect: number;
      outcomeCorrect: number;
      languageAccuracy: number;
      scriptAccuracy: number;
      outcomeAccuracy: number;
    }
  >;
}

function ratio(num: number, den: number): number {
  return den === 0 ? 0 : Number((num / den).toFixed(4));
}

export function computeLanguageMetrics(results: ScoredCaseResult[]): LanguageMetricsSummary {
  const byLanguage: LanguageMetricsSummary["byLanguage"] = {};
  let langOk = 0;
  let scriptOk = 0;

  for (const r of results) {
    if (r.correctLanguage) langOk += 1;
    if (r.correctScript) scriptOk += 1;
    const bucket = byLanguage[r.language] ?? {
      total: 0,
      languageCorrect: 0,
      scriptCorrect: 0,
      outcomeCorrect: 0,
      languageAccuracy: 0,
      scriptAccuracy: 0,
      outcomeAccuracy: 0,
    };
    bucket.total += 1;
    if (r.correctLanguage) bucket.languageCorrect += 1;
    if (r.correctScript) bucket.scriptCorrect += 1;
    if (r.correctOutcome) bucket.outcomeCorrect += 1;
    byLanguage[r.language] = bucket;
  }

  for (const bucket of Object.values(byLanguage)) {
    bucket.languageAccuracy = ratio(bucket.languageCorrect, bucket.total);
    bucket.scriptAccuracy = ratio(bucket.scriptCorrect, bucket.total);
    bucket.outcomeAccuracy = ratio(bucket.outcomeCorrect, bucket.total);
  }

  return {
    total: results.length,
    languageAccuracy: ratio(langOk, results.length),
    scriptAccuracy: ratio(scriptOk, results.length),
    byLanguage,
  };
}
