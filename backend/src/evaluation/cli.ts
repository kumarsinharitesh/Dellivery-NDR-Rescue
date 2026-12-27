import { getEnv } from "../config/env.js";
import { getPrisma } from "../config/prisma.js";
import { loadNdrEvents, loadSampleConversations } from "./datasetLoader.js";
import { validateConversationDataset, validateNdrDataset } from "./datasetValidator.js";
import { persistEvaluationRun } from "./evaluationPersistence.js";
import { runDatasetEvaluation } from "./evaluationRunner.js";
import { runRegressionChecks } from "./regressionRunner.js";

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return undefined;
  return process.argv[idx + 1];
}

async function main() {
  const cmd = process.argv[2] ?? "validate";
  const limitRaw = getArgValue("--limit");
  const limit = limitRaw ? Number(limitRaw) : undefined;

  if (cmd === "validate") {
    const ndr = validateNdrDataset(loadNdrEvents());
    const conv = validateConversationDataset(loadSampleConversations());
    console.log(JSON.stringify({ ndr, conv }, null, 2));
    if (!ndr.valid || !conv.valid) process.exit(1);
    return;
  }

  if (cmd === "regression") {
    const checks = runRegressionChecks();
    const allPass = checks.every((c) => c.passed);
    console.log(JSON.stringify({ allPass, checks }, null, 2));
    if (!allPass) process.exit(1);
    return;
  }

  const prisma = getPrisma();
  try {
    if (cmd === "mock" || cmd === "live") {
      const env = getEnv();
      if (cmd === "live" && !env.SARVAM_API_KEY) {
        console.error("SARVAM_API_KEY is not configured; cannot run live Sarvam 105B evaluation.");
        process.exit(1);
      }
      const summary = await runDatasetEvaluation({
        prisma,
        mode: cmd === "mock" ? "mock_controlled" : "live_sarvam_controlled",
        limit,
        sarvamApiKey: env.SARVAM_API_KEY,
        sarvamBaseUrl: env.SARVAM_BASE_URL,
      });
      const runId = await persistEvaluationRun(prisma, summary);
      console.log(
        JSON.stringify(
          {
            runId,
            runTag: summary.runTag,
            mode: summary.mode,
            model: summary.model,
            totalCases: summary.totalCases,
            completedCases: summary.completedCases,
            failedCases: summary.failedCases,
            outcome: {
              correct: summary.outcome.correct,
              overallAccuracy: summary.outcome.overallAccuracy,
              macroF1: summary.outcome.macroF1,
              weightedF1: summary.outcome.weightedF1,
              falseRtoRate: summary.outcome.falseRtoRate,
              falseOptOutRate: summary.outcome.falseOptOutRate,
              falseRescheduleRate: summary.outcome.falseRescheduleRate,
            },
            language: summary.language,
            extraction: summary.extraction,
            safety: summary.safety,
            tokens: summary.tokens,
            perClass: summary.outcome.perClass,
          },
          null,
          2,
        ),
      );
      return;
    }

    if (cmd === "report") {
      const latest = await prisma.evaluationRun.findMany({
        orderBy: { startedAt: "desc" },
        take: 5,
        select: {
          runTag: true,
          mode: true,
          model: true,
          status: true,
          totalCases: true,
          completedCases: true,
          failedCases: true,
          metricsJson: true,
          startedAt: true,
        },
      });
      console.log(JSON.stringify(latest, null, 2));
      return;
    }

    console.error(`Unknown eval command: ${cmd}`);
    process.exit(1);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
