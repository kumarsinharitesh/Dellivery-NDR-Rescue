import type { Prisma, PrismaClient } from "@prisma/client";
import type { EvaluationRunSummary } from "./evaluationRunner.js";

/**
 * Persists sanitized evaluation run summaries and per-case results to PostgreSQL.
 * Never stores raw customer messages, phones, addresses, pincodes, or API keys.
 */
export async function persistEvaluationRun(
  prisma: PrismaClient,
  summary: EvaluationRunSummary,
): Promise<string> {
  const run = await prisma.evaluationRun.upsert({
    where: { runTag: summary.runTag },
    update: {
      status: summary.failedCases === summary.totalCases && summary.totalCases > 0 ? "FAILED" : "COMPLETED",
      completedCases: summary.completedCases,
      failedCases: summary.failedCases,
      metricsJson: {
        outcome: summary.outcome,
        language: summary.language,
        extraction: summary.extraction,
        safety: summary.safety,
        tokens: summary.tokens,
      } as unknown as Prisma.InputJsonValue,
      completedAt: new Date(),
    },
    create: {
      runTag: summary.runTag,
      mode: summary.mode,
      model: summary.model,
      datasetVersion: "dellivery_pack_v1.1",
      datasetHash: summary.datasetHash,
      status: summary.failedCases === summary.totalCases && summary.totalCases > 0 ? "FAILED" : "COMPLETED",
      totalCases: summary.totalCases,
      completedCases: summary.completedCases,
      failedCases: summary.failedCases,
      metricsJson: {
        outcome: summary.outcome,
        language: summary.language,
        extraction: summary.extraction,
        safety: summary.safety,
        tokens: summary.tokens,
      } as unknown as Prisma.InputJsonValue,
      completedAt: new Date(),
    },
  });

  for (const r of summary.results) {
    await prisma.evaluationResult.upsert({
      where: { runId_caseId: { runId: run.id, caseId: r.caseId } },
      update: {
        actualAction: r.actualAction,
        actualLanguage: r.actualLanguage,
        actualScript: r.actualScript,
        finalState: r.finalState,
        correctOutcome: r.correctOutcome,
        correctLanguage: r.correctLanguage,
        correctScript: r.correctScript,
        dateValid: r.dateValid,
        piiLeakDetected: r.piiLeakDetected,
        bannedPromiseDetected: r.bannedPromiseDetected,
        stopCompliant: r.stopCompliant,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        latencyMs: r.totalLatencyMs,
        errorMessage: r.errorMessage,
        detailsSanitized: {
          slotMatched: r.slotMatched,
          dateMatched: r.dateMatched,
          reminderOk: r.reminderOk,
          tmsWriteSimulated: r.tmsWriteSimulated,
          tmsActionsTriggered: r.tmsActionsTriggered,
        } as Prisma.InputJsonValue,
      },
      create: {
        runId: run.id,
        caseId: r.caseId,
        reasonCode: r.reasonCode,
        language: r.language,
        script: r.expectedScript,
        goldAction: r.goldAction,
        actualAction: r.actualAction,
        actualLanguage: r.actualLanguage,
        actualScript: r.actualScript,
        finalState: r.finalState,
        correctOutcome: r.correctOutcome,
        correctLanguage: r.correctLanguage,
        correctScript: r.correctScript,
        dateValid: r.dateValid,
        piiLeakDetected: r.piiLeakDetected,
        bannedPromiseDetected: r.bannedPromiseDetected,
        stopCompliant: r.stopCompliant,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        latencyMs: r.totalLatencyMs,
        errorMessage: r.errorMessage,
        detailsSanitized: {
          slotMatched: r.slotMatched,
          dateMatched: r.dateMatched,
          reminderOk: r.reminderOk,
          tmsWriteSimulated: r.tmsWriteSimulated,
          tmsActionsTriggered: r.tmsActionsTriggered,
        } as Prisma.InputJsonValue,
      },
    });
  }

  return run.id;
}
