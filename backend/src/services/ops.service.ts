import { getPrisma } from "../config/prisma.js";

export interface AnalyticsFilter {
  from?: Date;
  to?: Date;
  brand?: string;
}

export async function getOpsOverview(filter: AnalyticsFilter = {}) {
  const prisma = getPrisma();
  const dateFilter =
    filter.from || filter.to
      ? {
          ...(filter.from ? { gte: filter.from } : {}),
          ...(filter.to ? { lte: filter.to } : {}),
        }
      : undefined;

  const ndrWhere = {
    ...(dateFilter ? { attemptedAt: dateFilter } : {}),
    ...(filter.brand ? { shipment: { brand: filter.brand } } : {}),
  };

  const shipmentWhere = {
    ...(filter.brand ? { brand: filter.brand } : {}),
    ...(dateFilter ? { createdAt: dateFilter } : {}),
  };

  const convDateFilter = dateFilter ? { createdAt: dateFilter } : undefined;
  const brandConvFilter = filter.brand ? { ndrEvent: { shipment: { brand: filter.brand } } } : {};

  const [
    totalNdr,
    needsHuman,
    optedOut,
    activeTakeovers,
    pendingJobs,
    failedWrites,
    activeConversations,
    resolvedConversations,
    reattemptsScheduled,
    confirmedRescued,
    rtoConfirmed,
    chatContactedNdrs,
    deliveredContacts,
    answeredVoiceCalls,
    totalVoiceCalls,
    resolvedNdrs,
    costedModelUsage,
    costedVoiceCalls,
  ] = await Promise.all([
    prisma.ndrEvent.count({ where: ndrWhere }),
    prisma.ndrEvent.count({ where: { ...ndrWhere, state: "NEEDS_HUMAN" } }),
    prisma.optOut.count(),
    prisma.humanTakeover.count({ where: { status: "ACTIVE" } }),
    prisma.backgroundJob.count({ where: { status: "PENDING" } }),
    prisma.tmsWriteIntent.count({ where: { status: { in: ["FAILED", "UNKNOWN"] } } }),
    prisma.conversation.count({
      where: {
        ...convDateFilter,
        ...brandConvFilter,
        state: {
          in: [
            "CREATED",
            "ACTIVE",
            "WAITING_CUSTOMER",
            "COLLECTING_INFO",
            "COLLECTING_ADDRESS",
            "COLLECTING_SLOT",
            "AWAITING_CONFIRMATION",
            "PROCESSING_TMS",
            "RECONCILING",
            "NEEDS_HUMAN",
          ],
        },
      },
    }),
    prisma.conversation.count({
      where: {
        ...convDateFilter,
        ...brandConvFilter,
        state: { in: ["RESOLVED", "CLOSED", "OPTED_OUT"] },
      },
    }),
    prisma.tmsWriteIntent.count({
      where: {
        ...(dateFilter ? { createdAt: dateFilter } : {}),
        actionType: "REATTEMPT",
        status: "SUCCEEDED",
        ...(filter.brand ? { shipment: { brand: filter.brand } } : {}),
      },
    }),
    // RESCUED = TMS-confirmed DELIVERED only (never scheduled reattempts!)
    prisma.shipment.count({ where: { ...shipmentWhere, deliveryStatus: "DELIVERED" } }),
    prisma.shipment.count({
      where: {
        ...shipmentWhere,
        deliveryStatus: { in: ["RTO_INITIATED", "RTO_COMPLETED"] },
      },
    }),
    // Conversations where an outbound message was actually delivered to the customer
    prisma.conversation.count({
      where: {
        ...convDateFilter,
        ...brandConvFilter,
        messages: { some: { direction: "OUTBOUND" } },
      },
    }),
    prisma.customerContactAttempt.count({
      where: {
        ...(dateFilter ? { attemptedAt: dateFilter } : {}),
        status: { in: ["DELIVERED", "SENT"] },
        channel: { in: ["CHAT", "WHATSAPP", "SMS"] },
        ...(filter.brand ? { shipment: { brand: filter.brand } } : {}),
      },
    }),
    prisma.voiceCall.count({
      where: {
        answeredAt: { not: null },
        ...(filter.brand ? { shipment: { brand: filter.brand } } : {}),
      },
    }),
    prisma.voiceCall.count({
      where: filter.brand ? { shipment: { brand: filter.brand } } : {},
    }),
    prisma.ndrEvent.findMany({
      where: { ...ndrWhere, resolvedAt: { not: null } },
      select: { attemptedAt: true, resolvedAt: true },
      take: 1000,
    }),
    prisma.modelUsage.aggregate({
      where: { costInr: { gt: 0 } },
      _sum: { costInr: true },
      _count: { _all: true },
    }),
    prisma.voiceCall.aggregate({
      where: { costAvailable: true },
      _sum: { costPaise: true },
      _count: { _all: true },
    }),
  ]);

  const customersContacted = Math.min(
    totalNdr,
    Math.max(chatContactedNdrs, deliveredContacts) + answeredVoiceCalls,
  );

  const durationsMin = resolvedNdrs
    .map((r) => (r.resolvedAt ? (r.resolvedAt.getTime() - r.attemptedAt.getTime()) / 60_000 : null))
    .filter((v): v is number => v !== null && v >= 0)
    .sort((a, b) => a - b);

  const medianResolutionMinutes =
    durationsMin.length > 0
      ? Number(durationsMin[Math.floor(durationsMin.length / 2)]!.toFixed(1))
      : null;

  const hasPricingData =
    costedModelUsage._count._all > 0 || costedVoiceCalls._count._all > 0;
  const totalKnownCostInr =
    Number(costedModelUsage._sum.costInr ?? 0) +
    Number(costedVoiceCalls._sum.costPaise ?? 0) / 100;

  return {
    totalNdr,
    customersContacted,
    activeConversations,
    resolvedConversations,
    reattemptsScheduled,
    confirmedRescued,
    rtoConfirmed,
    rescuePct: totalNdr > 0 ? Number(((confirmedRescued / totalNdr) * 100).toFixed(1)) : null,
    reattemptSuccessPct:
      reattemptsScheduled > 0
        ? Number(((confirmedRescued / reattemptsScheduled) * 100).toFixed(1))
        : null,
    medianResolutionMinutes,
    voiceAnswerRatePct:
      totalVoiceCalls > 0
        ? Number(((answeredVoiceCalls / totalVoiceCalls) * 100).toFixed(1))
        : null,
    costPerRescuedInr:
      hasPricingData && confirmedRescued > 0
        ? Number((totalKnownCostInr / confirmedRescued).toFixed(2))
        : null,
    pricingConfigured: hasPricingData,
    needsHuman,
    optedOut,
    activeTakeovers,
    pendingJobs,
    failedWrites,
  };
}

export async function getAnalyticsSummary(filter: AnalyticsFilter = {}) {
  const prisma = getPrisma();
  const ndrWhere = {
    ...(filter.from || filter.to
      ? {
          attemptedAt: {
            ...(filter.from ? { gte: filter.from } : {}),
            ...(filter.to ? { lte: filter.to } : {}),
          },
        }
      : {}),
    ...(filter.brand ? { shipment: { brand: filter.brand } } : {}),
  };

  const [
    byReason,
    byState,
    byDeliveryStatus,
    byOutcome,
    byLanguage,
    byVoiceStatus,
    recentNdrs,
    brandShipments,
    modelCostAgg,
  ] = await Promise.all([
    prisma.ndrEvent.groupBy({ by: ["reasonCode"], where: ndrWhere, _count: { _all: true } }),
    prisma.ndrEvent.groupBy({ by: ["state"], where: ndrWhere, _count: { _all: true } }),
    prisma.shipment.groupBy({
      by: ["deliveryStatus"],
      where: filter.brand ? { brand: filter.brand } : undefined,
      _count: { _all: true },
    }),
    prisma.conversationOutcome.groupBy({ by: ["action"], _count: { _all: true } }),
    prisma.conversation.groupBy({ by: ["detectedLanguage"], _count: { _all: true } }),
    prisma.voiceCall.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.ndrEvent.findMany({
      where: ndrWhere,
      select: { attemptedAt: true },
      orderBy: { attemptedAt: "asc" },
      take: 2000,
    }),
    prisma.shipment.groupBy({
      by: ["brand", "deliveryStatus"],
      _count: { _all: true },
    }),
    prisma.modelUsage.aggregate({
      _sum: { costInr: true, inputTokens: true, outputTokens: true, totalTokens: true },
      _count: { _all: true },
    }),
  ]);

  const dailyBuckets = new Map<string, number>();
  for (const row of recentNdrs) {
    const day = row.attemptedAt.toISOString().slice(0, 10);
    dailyBuckets.set(day, (dailyBuckets.get(day) ?? 0) + 1);
  }
  const dailyNdrVolume = Array.from(dailyBuckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, count]) => ({ date, count }));

  const brandMap = new Map<string, { brand: string; total: number; delivered: number; rto: number }>();
  for (const row of brandShipments) {
    const entry = brandMap.get(row.brand) ?? { brand: row.brand, total: 0, delivered: 0, rto: 0 };
    entry.total += row._count._all;
    if (row.deliveryStatus === "DELIVERED") entry.delivered += row._count._all;
    if (row.deliveryStatus === "RTO_INITIATED" || row.deliveryStatus === "RTO_COMPLETED") {
      entry.rto += row._count._all;
    }
    brandMap.set(row.brand, entry);
  }

  return {
    ndrByReason: byReason.map((r) => ({ reasonCode: r.reasonCode, count: r._count._all })),
    ndrByState: byState.map((s) => ({ state: s.state, count: s._count._all })),
    shipmentsByDeliveryStatus: byDeliveryStatus.map((d) => ({
      deliveryStatus: d.deliveryStatus,
      count: d._count._all,
    })),
    outcomesByAction: byOutcome.map((o) => ({ action: o.action, count: o._count._all })),
    languageDistribution: byLanguage.map((l) => ({
      language: l.detectedLanguage ?? "unknown",
      count: l._count._all,
    })),
    voiceByStatus: byVoiceStatus.map((v) => ({ status: v.status, count: v._count._all })),
    dailyNdrVolume,
    brandPerformance: Array.from(brandMap.values()).sort((a, b) => b.total - a.total),
    modelUsage: {
      totalCostInr:
        Number(modelCostAgg._sum.costInr ?? 0) > 0 ? Number(modelCostAgg._sum.costInr) : null,
      inputTokens: modelCostAgg._sum.inputTokens ?? 0,
      outputTokens: modelCostAgg._sum.outputTokens ?? 0,
      totalTokens: modelCostAgg._sum.totalTokens ?? 0,
      requests: modelCostAgg._count._all,
    },
  };
}

export async function listVoiceCalls(limit = 50) {
  const prisma = getPrisma();
  return prisma.voiceCall.findMany({
    take: limit,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      shipmentId: true,
      ndrEventId: true,
      conversationId: true,
      provider: true,
      providerCallId: true,
      providerSubmitStatus: true,
      status: true,
      attemptNo: true,
      languageCode: true,
      durationSec: true,
      sttDurationSec: true,
      ttsCharacters: true,
      outcomeSummary: true,
      failureReason: true,
      costPaise: true,
      costAvailable: true,
      initiatedAt: true,
      ringingAt: true,
      answeredAt: true,
      completedAt: true,
      shipment: { select: { awb: true, brand: true, deliveryStatus: true } },
    },
  });
}
