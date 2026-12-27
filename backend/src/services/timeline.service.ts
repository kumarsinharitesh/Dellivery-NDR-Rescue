import type { Prisma, PrismaClient } from "@prisma/client";
import { redactValue } from "../utils/redact.js";

export interface TimelineEventInput {
  shipmentId: string;
  ndrEventId?: string | null;
  dedupeKey?: string;
  eventType: string;
  actorType: "SYSTEM" | "TMS" | "WEBHOOK" | "POLLER" | "CUSTOMER" | "AI_AGENT" | "HUMAN_OPERATOR";
  summary: string;
  payload?: Record<string, unknown>;
  occurredAt?: Date;
}

type DbClient = PrismaClient | Prisma.TransactionClient;

/**
 * Persists a sanitized timeline event idempotently using `dedupeKey` when provided,
 * preventing duplicate timeline records during retries or duplicate webhooks.
 */
export async function recordTimelineEvent(db: DbClient, input: TimelineEventInput): Promise<void> {
  const payloadSanitized = redactValue(input.payload ?? {}) as Prisma.InputJsonValue;
  const data = {
    shipmentId: input.shipmentId,
    ndrEventId: input.ndrEventId ?? null,
    dedupeKey: input.dedupeKey,
    eventType: input.eventType,
    actorType: input.actorType,
    summary: input.summary,
    payloadSanitized,
    occurredAt: input.occurredAt ?? new Date(),
  };

  if (input.dedupeKey) {
    await db.timelineEvent.upsert({
      where: { dedupeKey: input.dedupeKey },
      update: {},
      create: data,
    });
    return;
  }

  await db.timelineEvent.create({ data });
}
