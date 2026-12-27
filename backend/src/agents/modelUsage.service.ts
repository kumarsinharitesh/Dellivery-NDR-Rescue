import type { PrismaClient } from "@prisma/client";
import { getEnv } from "../config/env.js";
import type { SarvamUsage } from "../integrations/sarvam/schemas.js";

export interface RecordUsageInput {
  conversationId?: string | null;
  shipmentId?: string | null;
  model: string;
  operation: string;
  usage: SarvamUsage | null;
  usageReported: boolean;
  latencyMs: number;
  success: boolean;
  errorCode?: string | null;
  piiRedactedVerified: boolean;
}

/**
 * Persists real provider-reported token usage into `model_usage`.
 * Never fabricates estimated token counts as provider-reported usage.
 */
export async function recordModelUsage(
  prisma: PrismaClient,
  input: RecordUsageInput,
): Promise<void> {
  const env = getEnv();
  const hasRates =
    env.SARVAM_INPUT_COST_PER_MTOK_INR !== undefined &&
    env.SARVAM_OUTPUT_COST_PER_MTOK_INR !== undefined;

  const inputTokens = input.usageReported && input.usage ? input.usage.prompt_tokens : 0;
  const outputTokens = input.usageReported && input.usage ? input.usage.completion_tokens : 0;
  const totalTokens = input.usageReported && input.usage ? input.usage.total_tokens : null;

  const costInr =
    input.usageReported && hasRates
      ? (inputTokens / 1_000_000) * env.SARVAM_INPUT_COST_PER_MTOK_INR! +
        (outputTokens / 1_000_000) * env.SARVAM_OUTPUT_COST_PER_MTOK_INR!
      : 0;

  await prisma.modelUsage.create({
    data: {
      conversationId: input.conversationId ?? null,
      shipmentId: input.shipmentId ?? null,
      provider: "sarvam",
      model: input.model,
      operation: input.operation,
      inputTokens,
      outputTokens,
      totalTokens,
      costInr,
      latencyMs: Math.max(0, Math.round(input.latencyMs)),
      success: input.success,
      errorCode: input.errorCode ?? null,
      usageReported: input.usageReported,
      piiRedactedVerified: input.piiRedactedVerified,
    },
  });
}

export async function getSarvamObservabilityMetrics(prisma: PrismaClient) {
  const [total, succeeded, failed, validationFailures, usageAgg, outcomeCounts] = await Promise.all([
    prisma.modelUsage.count({ where: { model: "sarvam-105b" } }),
    prisma.modelUsage.count({ where: { model: "sarvam-105b", success: true } }),
    prisma.modelUsage.count({ where: { model: "sarvam-105b", success: false } }),
    prisma.modelUsage.count({ where: { model: "sarvam-105b", errorCode: "INVALID_OUTPUT" } }),
    prisma.modelUsage.aggregate({
      where: { model: "sarvam-105b", usageReported: true },
      _sum: { inputTokens: true, outputTokens: true, totalTokens: true, costInr: true },
      _avg: { latencyMs: true },
    }),
    prisma.conversationOutcome.groupBy({ by: ["action"], _count: { _all: true } }),
  ]);

  return {
    model: "sarvam-105b",
    requestCount: total,
    successCount: succeeded,
    failureCount: failed,
    successRate: total > 0 ? Number((succeeded / total).toFixed(4)) : 0,
    failureRate: total > 0 ? Number((failed / total).toFixed(4)) : 0,
    validationFailures,
    averageLatencyMs: Math.round(usageAgg._avg.latencyMs ?? 0),
    reportedUsageTokens: {
      input: usageAgg._sum.inputTokens ?? 0,
      output: usageAgg._sum.outputTokens ?? 0,
      total: usageAgg._sum.totalTokens ?? 0,
      costInr: Number(usageAgg._sum.costInr ?? 0),
    },
    outcomesByAction: outcomeCounts.map((o) => ({ action: o.action, count: o._count._all })),
  };
}
