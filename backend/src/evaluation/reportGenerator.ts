import type { EvaluationRunSummary } from "./evaluationRunner.js";

export function formatPct(val: number): string {
  return `${(val * 100).toFixed(1)}%`;
}

export function generateOutcomeMarkdownTable(summary: EvaluationRunSummary): string {
  const rows = summary.outcome.perClass.map(
    (c) =>
      `| \`${c.label}\` | ${c.support} | ${c.tp} | ${c.fp} | ${c.fn} | ${formatPct(c.precision)} | ${formatPct(c.recall)} | ${c.f1.toFixed(3)} |`,
  );
  return [
    "| Gold Action | Support | TP | FP | FN | Precision | Recall | F1 |",
    "|-------------|---------|----|----|----|-----------|--------|----|",
    ...rows,
  ].join("\n");
}

export function generateLanguageMarkdownTable(summary: EvaluationRunSummary): string {
  const rows = Object.entries(summary.language.byLanguage).map(
    ([lang, b]) =>
      `| \`${lang}\` | ${b.total} | ${formatPct(b.languageAccuracy)} | ${formatPct(b.scriptAccuracy)} | ${formatPct(b.outcomeAccuracy)} |`,
  );
  return [
    "| Language | Cases | Lang Accuracy | Script Accuracy | Outcome Accuracy |",
    "|----------|-------|---------------|-----------------|------------------|",
    ...rows,
  ].join("\n");
}
