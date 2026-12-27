import type { BrandConfig, Prisma, PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { getEnv } from "../config/env.js";
import { evaluateVoiceComplianceGate } from "../integrations/voice/compliance.js";
import type { VoiceProvider } from "../integrations/voice/provider.js";
import { recordTimelineEvent } from "../services/timeline.service.js";
import { decryptPii, normalizeIndianPhone } from "../utils/crypto.js";
import { logger } from "../utils/logger.js";
import { redactValue } from "../utils/redact.js";

export interface DispatchVoiceReminderResult {
  dispatched: boolean;
  reused?: boolean;
  voiceCallId?: string;
  providerCallId?: string | null;
  status:
    | "QUEUED"
    | "INITIATED"
    | "UNKNOWN_SUBMISSION"
    | "BLOCKED_OPT_OUT"
    | "BLOCKED_HUMAN_TAKEOVER"
    | "BLOCKED_REMINDER_CONSUMED"
    | "BLOCKED_COMPLIANCE"
    | "REJECTED";
  reasons?: string[];
}

export class VoiceCallService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly provider: VoiceProvider,
  ) {}

  /**
   * Idempotently dispatches at most ONE outbound voice reminder for a conversation.
   * Uses advisory lock + unique `logicalReminderKey` on BOTH `VoiceCall` and
   * `CustomerContactAttempt` so concurrent workers never place duplicate calls.
   */
  async dispatchVoiceReminder(params: {
    conversationId: string;
    correlationId?: string;
    now?: Date;
    skipComplianceForMock?: boolean;
  }): Promise<DispatchVoiceReminderResult> {
    const env = getEnv();
    const logicalReminderKey = `reminder:single:${params.conversationId}`;
    const lockKey = crypto
      .createHash("sha256")
      .update(logicalReminderKey)
      .digest()
      .readInt32BE(0);

    const prep = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockKey})`;

      const conv = await tx.conversation.findUnique({
        where: { id: params.conversationId },
        include: {
          ndrEvent: {
            include: { shipment: { include: { brandConfig: true } } },
          },
        },
      });
      if (!conv) {
        return { kind: "blocked" as const, status: "REJECTED" as const, reasons: ["CONVERSATION_NOT_FOUND"] };
      }

      const shipment = conv.ndrEvent.shipment;
      const brandConfig = shipment.brandConfig;

      // 1. Existing reminder / call check (one reminder policy across CHAT & VOICE)
      const existingCall = await tx.voiceCall.findUnique({ where: { logicalReminderKey } });
      if (existingCall) {
        return {
          kind: "reused" as const,
          voiceCall: existingCall,
        };
      }
      const existingAttempt = await tx.customerContactAttempt.findUnique({
        where: { logicalReminderKey },
      });
      if (existingAttempt || conv.reminderCount >= 1) {
        return {
          kind: "blocked" as const,
          status: "BLOCKED_REMINDER_CONSUMED" as const,
          reasons: ["REMINDER_ALREADY_CONSUMED"],
        };
      }

      // 2. Opt-out & takeover gates
      const optOut = await tx.optOut.findUnique({
        where: {
          tenantKey_phoneHash: {
            tenantKey: shipment.tenantKey,
            phoneHash: shipment.customerPhoneHash,
          },
        },
      });
      if (optOut || conv.state === "OPTED_OUT") {
        return {
          kind: "blocked" as const,
          status: "BLOCKED_OPT_OUT" as const,
          reasons: ["CUSTOMER_OPTED_OUT"],
        };
      }
      if (conv.controlMode === "HUMAN") {
        return {
          kind: "blocked" as const,
          status: "BLOCKED_HUMAN_TAKEOVER" as const,
          reasons: ["HUMAN_TAKEOVER_ACTIVE"],
        };
      }
      if (["RESOLVED", "CLOSED", "NEEDS_HUMAN"].includes(conv.state)) {
        return {
          kind: "blocked" as const,
          status: "BLOCKED_REMINDER_CONSUMED" as const,
          reasons: [`CONVERSATION_${conv.state}`],
        };
      }

      // 3. Compliance gate (for Exotel live mode; mock allowed when skipComplianceForMock=true)
      if (this.provider.name === "exotel" && !params.skipComplianceForMock) {
        const compliance = evaluateVoiceComplianceGate({
          env,
          brandConfig,
          now: params.now,
        });
        if (!compliance.allowed) {
          return {
            kind: "blocked" as const,
            status: "BLOCKED_COMPLIANCE" as const,
            reasons: compliance.reasons,
          };
        }
      }

      // 4. Persist VoiceCall + CustomerContactAttempt BEFORE calling provider
      const voiceCall = await tx.voiceCall.create({
        data: {
          shipmentId: shipment.id,
          ndrEventId: conv.ndrEventId,
          conversationId: conv.id,
          logicalReminderKey,
          provider: this.provider.name,
          providerSubmitStatus: "SUBMITTING",
          status: "QUEUED",
          attemptNo: 1,
          languageCode: conv.detectedLanguage ?? "english",
          costAvailable: false,
          metadataSanitized: { channel: "VOICE", recordingEnabled: false },
        },
      });

      await tx.customerContactAttempt.create({
        data: {
          shipmentId: shipment.id,
          ndrEventId: conv.ndrEventId,
          conversationId: conv.id,
          channel: "VOICE",
          attemptType: "REMINDER",
          logicalReminderKey,
          attemptNo: 1,
          status: "QUEUED",
          destinationHash: shipment.customerPhoneHash,
        },
      });

      // Consume the single reminder slot atomically across channels
      await tx.conversation.update({
        where: { id: conv.id },
        data: { reminderCount: 1, reminderSentAt: new Date() },
      });

      // Cancel any queued chat reminder jobs
      await tx.backgroundJob.updateMany({
        where: { dedupeKey: `reminder:${conv.id}`, status: "PENDING" },
        data: { status: "CANCELLED", lastError: "Superseded by voice reminder" },
      });

      await recordTimelineEvent(tx, {
        shipmentId: shipment.id,
        ndrEventId: conv.ndrEventId,
        dedupeKey: `voice-queued:${voiceCall.id}`,
        eventType: "VOICE_CALL_QUEUED",
        actorType: "SYSTEM",
        summary: `Voice reminder queued via ${this.provider.name} (recording disabled)`,
        payload: { voiceCallId: voiceCall.id, provider: this.provider.name },
      });

      return { kind: "ready" as const, voiceCall, shipment, brandConfig };
    });

    if (prep.kind === "blocked") {
      return { dispatched: false, status: prep.status, reasons: prep.reasons };
    }
    if (prep.kind === "reused") {
      return {
        dispatched: prep.voiceCall.providerSubmitStatus === "ACCEPTED",
        reused: true,
        voiceCallId: prep.voiceCall.id,
        providerCallId: prep.voiceCall.providerCallId,
        status:
          prep.voiceCall.providerSubmitStatus === "UNKNOWN_SUBMISSION"
            ? "UNKNOWN_SUBMISSION"
            : prep.voiceCall.providerSubmitStatus === "REJECTED"
              ? "REJECTED"
              : "INITIATED",
      };
    }

    // Decrypt phone ONLY immediately before authorized provider request; NEVER log it.
    const toPhoneE164 = normalizeIndianPhone(
      decryptPii(prep.shipment.customerPhoneEnc, env.APP_ENCRYPTION_KEY),
    );
    const maxDurationSec =
      prep.brandConfig?.voiceMaxDurationSec ?? env.VOICE_MAX_DURATION_SECONDS;
    const recordEnabled =
      env.VOICE_RECORDING_ENABLED && Boolean(prep.brandConfig?.voiceRecordingEnabled);

    const callResult = await this.provider.initiateCall({
      logicalReminderKey,
      toPhoneE164,
      callerId: env.EXOTEL_CALLER_ID || "MOCK_CALLER_ID",
      streamUrl: env.VOICE_STREAM_PUBLIC_URL ?? "wss://unconfigured.invalid/voice/stream",
      statusCallbackUrl: env.VOICE_CALLBACK_PUBLIC_URL,
      record: recordEnabled,
      maxDurationSec,
      correlationId: params.correlationId,
    });

    if (callResult.submitStatus === "ACCEPTED") {
      await this.prisma.voiceCall.update({
        where: { id: prep.voiceCall.id },
        data: {
          providerCallId: callResult.providerCallId,
          providerSubmitStatus: "ACCEPTED",
          status: "INITIATED",
          initiatedAt: new Date(),
          metadataSanitized: {
            providerStatus: callResult.providerStatus,
            httpStatus: callResult.httpStatus,
            recordingEnabled: recordEnabled,
          },
        },
      });
      await this.prisma.customerContactAttempt.updateMany({
        where: { logicalReminderKey },
        data: { status: "SENT", providerMsgId: callResult.providerCallId },
      });
      return {
        dispatched: true,
        voiceCallId: prep.voiceCall.id,
        providerCallId: callResult.providerCallId,
        status: "INITIATED",
      };
    }

    if (callResult.submitStatus === "UNKNOWN_SUBMISSION") {
      // NEVER redial blindly! Route for reconciliation / human ops review.
      await this.prisma.voiceCall.update({
        where: { id: prep.voiceCall.id },
        data: {
          providerSubmitStatus: "UNKNOWN_SUBMISSION",
          failureReason: callResult.errorCode ?? "UNKNOWN_SUBMISSION",
        },
      });
      await recordTimelineEvent(this.prisma, {
        shipmentId: prep.shipment.id,
        ndrEventId: prep.voiceCall.ndrEventId,
        dedupeKey: `voice-unknown:${prep.voiceCall.id}`,
        eventType: "VOICE_SUBMISSION_UNKNOWN",
        actorType: "SYSTEM",
        summary: "Voice call submission outcome UNKNOWN; blocked automatic redial pending reconciliation",
        payload: { voiceCallId: prep.voiceCall.id, errorCode: callResult.errorCode },
      });
      logger.warn("Voice call submission UNKNOWN; will not redial", {
        voiceCallId: prep.voiceCall.id,
        errorCode: callResult.errorCode,
      });
      return {
        dispatched: false,
        voiceCallId: prep.voiceCall.id,
        status: "UNKNOWN_SUBMISSION",
        reasons: [callResult.errorCode ?? "UNKNOWN_SUBMISSION"],
      };
    }

    await this.prisma.voiceCall.update({
      where: { id: prep.voiceCall.id },
      data: {
        providerSubmitStatus: "REJECTED",
        status: "FAILED",
        failureReason: callResult.errorCode ?? "REJECTED",
        completedAt: new Date(),
      },
    });
    await this.prisma.customerContactAttempt.updateMany({
      where: { logicalReminderKey },
      data: { status: "FAILED", errorCode: callResult.errorCode ?? "REJECTED" },
    });
    return {
      dispatched: false,
      voiceCallId: prep.voiceCall.id,
      status: "REJECTED",
      reasons: [callResult.errorCode ?? "REJECTED"],
    };
  }

  /**
   * Idempotently processes provider status callbacks (`ringing`, `answered`, `terminal`).
   * Unanswered/failed calls consume the single reminder and route to NEEDS_HUMAN.
   */
  async processStatusWebhook(payload: Record<string, unknown>): Promise<{
    duplicate: boolean;
    eventKey: string;
    voiceCallId: string | null;
  }> {
    const normalized = this.provider.handleStatusWebhook(payload);
    const existing = await this.prisma.voiceWebhookEvent.findUnique({
      where: { eventKey: normalized.eventKey },
    });
    if (existing) {
      return { duplicate: true, eventKey: normalized.eventKey, voiceCallId: null };
    }

    await this.prisma.voiceWebhookEvent.create({
      data: {
        eventKey: normalized.eventKey,
        provider: normalized.provider,
        providerCallId: normalized.providerCallId || null,
        eventType: normalized.eventType,
        payloadSanitized: redactValue(payload) as Prisma.InputJsonValue,
        status: "RECEIVED",
      },
    });

    const voiceCall = normalized.providerCallId
      ? await this.prisma.voiceCall.findUnique({
          where: { providerCallId: normalized.providerCallId },
        })
      : null;

    if (!voiceCall) {
      await this.prisma.voiceWebhookEvent.update({
        where: { eventKey: normalized.eventKey },
        data: { status: "PROCESSED", processedAt: new Date() },
      });
      return { duplicate: false, eventKey: normalized.eventKey, voiceCallId: null };
    }

    await this.prisma.$transaction(async (tx) => {
      if (normalized.eventType === "ringing") {
        await tx.voiceCall.update({
          where: { id: voiceCall.id },
          data: { ringingAt: new Date() },
        });
      } else if (normalized.eventType === "answered") {
        await tx.voiceCall.update({
          where: { id: voiceCall.id },
          data: { status: "ANSWERED", answeredAt: new Date() },
        });
      } else {
        const failed = normalized.terminalStatus !== "completed";
        await tx.voiceCall.update({
          where: { id: voiceCall.id },
          data: {
            status: failed ? "FAILED" : "COMPLETED",
            durationSec: normalized.durationSec ?? voiceCall.durationSec,
            failureReason: normalized.failureReason ?? voiceCall.failureReason,
            outcomeSummary: normalized.terminalStatus ?? "completed",
            completedAt: new Date(),
          },
        });
        if (failed && voiceCall.conversationId) {
          // Single reminder consumed — route unanswered/failed call to human ops (NO second reminder!)
          await tx.conversation.update({
            where: { id: voiceCall.conversationId },
            data: { state: "NEEDS_HUMAN" },
          });
          if (voiceCall.ndrEventId) {
            await tx.ndrEvent.update({
              where: { id: voiceCall.ndrEventId },
              data: { state: "NEEDS_HUMAN" },
            });
          }
        }
      }

      await recordTimelineEvent(tx, {
        shipmentId: voiceCall.shipmentId,
        ndrEventId: voiceCall.ndrEventId,
        dedupeKey: `voice-cb:${normalized.eventKey}`,
        eventType: `VOICE_CALL_${normalized.eventType.toUpperCase()}`,
        actorType: "WEBHOOK",
        summary: `Voice call status: ${normalized.rawStatus}`,
        payload: {
          voiceCallId: voiceCall.id,
          eventType: normalized.eventType,
          durationSec: normalized.durationSec ?? null,
        },
      });

      await tx.voiceWebhookEvent.update({
        where: { eventKey: normalized.eventKey },
        data: { status: "PROCESSED", processedAt: new Date() },
      });
    });

    return { duplicate: false, eventKey: normalized.eventKey, voiceCallId: voiceCall.id };
  }
}

export function resolveReminderChannel(
  brandConfig: BrandConfig | null,
  globalVoiceFallbackEnabled: boolean,
  complianceAllowed: boolean,
): "CHAT" | "VOICE" {
  const wantsVoice =
    globalVoiceFallbackEnabled &&
    (brandConfig?.voiceFallbackEnabled || brandConfig?.reminderChannel === "VOICE");
  if (wantsVoice && complianceAllowed) {
    return "VOICE";
  }
  return "CHAT";
}

export async function getVoiceAnalyticsSummary(prisma: PrismaClient) {
  const [
    totalInitiated,
    answered,
    failed,
    completed,
    optedOut,
    usageAgg,
    deliveredRescued,
  ] = await Promise.all([
    prisma.voiceCall.count(),
    prisma.voiceCall.count({ where: { answeredAt: { not: null } } }),
    prisma.voiceCall.count({ where: { status: "FAILED" } }),
    prisma.voiceCall.count({ where: { status: "COMPLETED" } }),
    prisma.voiceCall.count({ where: { status: "OPTED_OUT" } }),
    prisma.voiceCall.aggregate({
      _avg: { durationSec: true },
      _sum: { sttDurationSec: true, ttsCharacters: true, costPaise: true },
    }),
    // Only TMS-confirmed DELIVERED counts as actually rescued!
    prisma.shipment.count({ where: { deliveryStatus: "DELIVERED" } }),
  ]);

  const costRecordedCount = await prisma.voiceCall.count({ where: { costAvailable: true } });

  return {
    callsInitiated: totalInitiated,
    callsAnswered: answered,
    callsFailed: failed,
    callsCompleted: completed,
    callsOptedOut: optedOut,
    averageDurationSec: Math.round(usageAgg._avg.durationSec ?? 0),
    sttDurationSec: usageAgg._sum.sttDurationSec ?? 0,
    ttsCharacters: usageAgg._sum.ttsCharacters ?? 0,
    costAvailable: costRecordedCount > 0,
    totalCostPaise: costRecordedCount > 0 ? (usageAgg._sum.costPaise ?? 0) : null,
    confirmedDeliveredShipments: deliveredRescued,
    note: "A connected phone call does NOT count as a rescued shipment; only TMS-confirmed DELIVERED status does.",
  };
}
