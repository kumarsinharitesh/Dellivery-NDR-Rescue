import type { PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { getEnv } from "../config/env.js";
import { sseHub } from "../events/sseHub.js";
import type { OpsActor } from "../middleware/auth.js";
import { recordTimelineEvent } from "../services/timeline.service.js";
import { encryptPii } from "../utils/crypto.js";
import { BadRequestError, ConflictError, NotFoundError } from "../utils/errors.js";
import { redactString } from "../utils/redact.js";

export class HumanTakeoverService {
  constructor(private readonly prisma: PrismaClient) {}

  async listHandoverQueue() {
    const [needsHumanConversations, activeTakeovers, unknownWrites] = await Promise.all([
      this.prisma.conversation.findMany({
        where: {
          OR: [{ state: "NEEDS_HUMAN" }, { state: "RECONCILING" }, { controlMode: "HUMAN" }],
        },
        orderBy: { updatedAt: "desc" },
        take: 100,
        select: {
          id: true,
          state: true,
          controlMode: true,
          detectedLanguage: true,
          reminderCount: true,
          updatedAt: true,
          ndrEvent: {
            select: {
              id: true,
              ndrId: true,
              reasonCode: true,
              shipment: {
                select: { id: true, awb: true, brand: true, addressCity: true, deliveryStatus: true },
              },
            },
          },
          outcome: { select: { action: true, reasonSummary: true } },
          humanTakeovers: {
            where: { status: "ACTIVE" },
            take: 1,
            select: { id: true, operatorId: true, operatorName: true, reason: true, notes: true, takenOverAt: true },
          },
        },
      }),
      this.prisma.humanTakeover.count({ where: { status: "ACTIVE" } }),
      this.prisma.tmsWriteIntent.findMany({
        where: { status: { in: ["UNKNOWN", "RECONCILING", "FAILED"] } },
        take: 50,
        orderBy: { updatedAt: "desc" },
        select: {
          id: true,
          actionType: true,
          status: true,
          lastErrorCode: true,
          updatedAt: true,
          shipment: { select: { awb: true, brand: true } },
        },
      }),
    ]);

    return {
      items: needsHumanConversations,
      activeTakeovers,
      unknownWrites,
    };
  }

  async takeOver(conversationId: string, actor: OpsActor, reason?: string) {
    const lockKey = crypto.createHash("sha256").update(conversationId).digest().readInt32BE(0);
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockKey})`;
      const conv = await tx.conversation.findUnique({
        where: { id: conversationId },
        include: { ndrEvent: true },
      });
      if (!conv) throw new NotFoundError("Conversation not found");

      const existingActive = await tx.humanTakeover.findFirst({
        where: { conversationId, status: "ACTIVE" },
      });
      if (existingActive && existingActive.operatorId !== actor.sub) {
        throw new ConflictError(`Conversation already owned by ${existingActive.operatorName}`);
      }

      const takeover =
        existingActive ??
        (await tx.humanTakeover.create({
          data: {
            conversationId,
            operatorId: actor.sub,
            operatorName: actor.name,
            reason: reason ?? "Manual operator takeover",
            status: "ACTIVE",
          },
        }));

      await tx.conversation.update({
        where: { id: conversationId },
        data: { controlMode: "HUMAN" },
      });

      await tx.backgroundJob.updateMany({
        where: { dedupeKey: `reminder:${conversationId}`, status: "PENDING" },
        data: { status: "CANCELLED", lastError: "Paused due to human takeover" },
      });

      await recordTimelineEvent(tx, {
        shipmentId: conv.ndrEvent.shipmentId,
        ndrEventId: conv.ndrEventId,
        dedupeKey: `takeover-start:${takeover.id}`,
        eventType: "HUMAN_TAKEOVER_STARTED",
        actorType: "HUMAN_OPERATOR",
        summary: `Human takeover started by ${actor.name}`,
        payload: { operatorId: actor.sub, takeoverId: takeover.id, reason: reason ?? null },
      });

      return takeover;
    });

    sseHub.publish("ops", "takeover.started", {
      conversationId,
      operatorName: actor.name,
      takeoverId: result.id,
    });
    return result;
  }

  async sendManualMessage(conversationId: string, actor: OpsActor, messageText: string) {
    const trimmed = messageText.trim();
    if (!trimmed) throw new BadRequestError("Message text cannot be empty");
    const env = getEnv();

    const msg = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.findUnique({
        where: { id: conversationId },
        include: { ndrEvent: { include: { shipment: true } } },
      });
      if (!conv) throw new NotFoundError("Conversation not found");
      if (conv.controlMode !== "HUMAN") {
        throw new ConflictError("Take over the conversation before sending manual messages");
      }

      const optOut = await tx.optOut.findUnique({
        where: {
          tenantKey_phoneHash: {
            tenantKey: conv.ndrEvent.shipment.tenantKey,
            phoneHash: conv.ndrEvent.shipment.customerPhoneHash,
          },
        },
      });
      if (optOut || conv.state === "OPTED_OUT") {
        throw new ConflictError("Cannot message a permanently opted-out customer");
      }

      const created = await tx.message.create({
        data: {
          conversationId,
          direction: "OUTBOUND",
          senderType: "HUMAN_OPERATOR",
          channel: "CHAT",
          bodyRedacted: redactString(trimmed),
          bodyEnc: encryptPii(trimmed, env.APP_ENCRYPTION_KEY),
          language: conv.detectedLanguage ?? "english",
          metadataJson: { operatorId: actor.sub, operatorName: actor.name },
        },
        select: {
          id: true,
          direction: true,
          senderType: true,
          bodyRedacted: true,
          language: true,
          createdAt: true,
        },
      });

      await recordTimelineEvent(tx, {
        shipmentId: conv.ndrEvent.shipmentId,
        ndrEventId: conv.ndrEventId,
        eventType: "OPERATOR_MESSAGE_SENT",
        actorType: "HUMAN_OPERATOR",
        summary: `Manual reply sent by ${actor.name}`,
        payload: { operatorId: actor.sub, messageId: created.id },
      });

      return created;
    });

    sseHub.publish("ops", "conversation.operator_message", {
      conversationId,
      messageId: msg.id,
      operatorName: actor.name,
    });
    return msg;
  }

  async addInternalNote(conversationId: string, actor: OpsActor, note: string) {
    const active = await this.prisma.humanTakeover.findFirst({
      where: { conversationId, status: "ACTIVE" },
    });
    if (!active) throw new ConflictError("No active human takeover found for this conversation");
    const combined = active.notes ? `${active.notes}\n[${actor.name}] ${note}` : `[${actor.name}] ${note}`;
    return this.prisma.humanTakeover.update({
      where: { id: active.id },
      data: { notes: combined },
    });
  }

  async completeTakeover(
    conversationId: string,
    actor: OpsActor,
    action: "RESUME_AI" | "RESOLVE" | "CLOSE",
    note?: string,
  ) {
    const updated = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.findUnique({
        where: { id: conversationId },
        include: { ndrEvent: true },
      });
      if (!conv) throw new NotFoundError("Conversation not found");

      await tx.humanTakeover.updateMany({
        where: { conversationId, status: "ACTIVE" },
        data: {
          status: action === "RESUME_AI" ? "RELEASED" : "RESOLVED",
          releasedAt: new Date(),
          ...(note ? { notes: note } : {}),
        },
      });

      const nextState =
        action === "RESUME_AI"
          ? conv.state === "NEEDS_HUMAN"
            ? "WAITING_CUSTOMER"
            : conv.state
          : action === "RESOLVE"
            ? "RESOLVED"
            : "CLOSED";

      const nextConv = await tx.conversation.update({
        where: { id: conversationId },
        data: {
          controlMode: action === "RESUME_AI" ? "AI" : conv.controlMode,
          state: nextState,
          closedAt: action === "RESUME_AI" ? null : new Date(),
        },
      });

      if (action === "RESOLVE" || action === "CLOSE") {
        await tx.ndrEvent.update({
          where: { id: conv.ndrEventId },
          data: { state: "RESOLVED", resolvedAt: new Date() },
        });
      }

      await recordTimelineEvent(tx, {
        shipmentId: conv.ndrEvent.shipmentId,
        ndrEventId: conv.ndrEventId,
        eventType: "HUMAN_TAKEOVER_ENDED",
        actorType: "HUMAN_OPERATOR",
        summary: `Human takeover ended (${action}) by ${actor.name}`,
        payload: { operatorId: actor.sub, action },
      });

      return nextConv;
    });

    sseHub.publish("ops", "takeover.ended", {
      conversationId,
      action,
      state: updated.state,
    });
    return updated;
  }
}
