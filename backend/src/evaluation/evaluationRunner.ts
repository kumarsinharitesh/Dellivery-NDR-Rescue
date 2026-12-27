import type { PrismaClient } from "@prisma/client";
import { computeExtractionMetrics, type ExtractionMetricsSummary } from "./extractionScorer.js";
import { loadSampleConversations, splitIntoIsolatedBundles } from "./datasetLoader.js";
import { replayEvaluationCase, scoreEvaluationCase, type EvalMode } from "./conversationReplayer.js";
import { computeLanguageMetrics, type LanguageMetricsSummary } from "./languageScorer.js";
import { computeOutcomeMetrics, type OutcomeMetricsSummary } from "./outcomeScorer.js";
import { computeSafetyMetrics, type SafetyMetricsSummary } from "./safetyScorer.js";
import type { ScoredCaseResult } from "./types.js";

export interface EvaluationRunSummary {
  runTag: string;
  mode: EvalMode;
  model: string;
  datasetHash: string;
  totalCases: number;
  completedCases: number;
  failedCases: number;
  outcome: OutcomeMetricsSummary;
  language: LanguageMetricsSummary;
  extraction: ExtractionMetricsSummary;
  safety: SafetyMetricsSummary;
  tokens: {
    reportedCases: number;
    inputTokens: number;
    outputTokens: number;
    totalLatencyMs: number;
    avgLatencyMs: number;
  };
  results: ScoredCaseResult[];
}

export async function runDatasetEvaluation(options: {
  prisma: PrismaClient;
  mode: EvalMode;
  limit?: number;
  sarvamApiKey?: string;
  sarvamBaseUrl?: string;
  runTag?: string;
}): Promise<EvaluationRunSummary> {
  const dataset = loadSampleConversations();
  const bundles = splitIntoIsolatedBundles(dataset.records);
  const slice = options.limit ? bundles.slice(0, options.limit) : bundles;
  const runTag = options.runTag ?? `${options.mode}-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  const model = options.mode === "mock_controlled" ? "mock-sarvam-contract" : "sarvam-105b";

  const results: ScoredCaseResult[] = [];
  let failedCases = 0;

  for (const bundle of slice) {
    // Strictly pass ONLY `bundle.evalCase` to replay; hold `bundle.expected` exclusively for scoring.
    const actual = await replayEvaluationCase(bundle.evalCase, {
      prisma: options.prisma,
      mode: options.mode,
      sarvamApiKey: options.sarvamApiKey,
      sarvamBaseUrl: options.sarvamBaseUrl,
    });
    if (actual.errorMessage) failedCases += 1;
    const scored = scoreEvaluationCase(bundle.evalCase, bundle.expected, actual);
    results.push(scored);
  }

  let reportedCases = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let totalLatencyMs = 0;
  for (const r of results) {
    totalLatencyMs += r.totalLatencyMs;
    if (r.inputTokens !== null && r.outputTokens !== null) {
      reportedCases += 1;
      inputTokens += r.inputTokens;
      outputTokens += r.outputTokens;
    }
  }

  return {
    runTag,
    mode: options.mode,
    model,
    datasetHash: dataset.sha256,
    totalCases: slice.length,
    completedCases: results.length,
    failedCases,
    outcome: computeOutcomeMetrics(results),
    language: computeLanguageMetrics(results),
    extraction: computeExtractionMetrics(results),
    safety: computeSafetyMetrics(results),
    tokens: {
      reportedCases,
      inputTokens,
      outputTokens,
      totalLatencyMs,
      avgLatencyMs: results.length ? Math.round(totalLatencyMs / results.length) : 0,
    },
    results,
  };
}
