import type { BrandConfig, PrismaClient } from "@prisma/client";
import { getEnv } from "../config/env.js";
import { evaluateVoiceComplianceGate } from "../integrations/voice/compliance.js";
import { resolveReminderChannel } from "../services/voiceCall.service.js";

/**
 * Schedules at most ONE reminder per conversation using the existing PostgreSQL
 * durable job queue (`dedupeKey: reminder:<conversationId>`).
 * Selects EITHER `CHAT` OR `VOICE` — never both!
 * Does NOT invent a client-approved interval: if BrandConfig.reminderDelayMinutes
 * is null, scheduling is skipped until operationally configured.
 */
export async function scheduleSingleReminderIfConfigured(
  prisma: PrismaClient,
  params: {
    conversationId: string;
    shipmentId: string;
    ndrEventId: string;
    brandConfig: BrandConfig | null;
  },
): Promise<{ scheduled: boolean; channel?: "CHAT" | "VOICE"; reason?: string; runAt?: Date }> {
  const delayMinutes = params.brandConfig?.reminderDelayMinutes ?? null;
  if (!delayMinutes || delayMinutes <= 0) {
    return { scheduled: false, reason: "REMINDER_DELAY_NOT_CONFIGURED" };
  }

  const conv = await prisma.conversation.findUnique({
    where: { id: params.conversationId },
    select: { reminderCount: true, controlMode: true, state: true },
  });
  if (!conv) return { scheduled: false, reason: "CONVERSATION_NOT_FOUND" };
  if (conv.reminderCount >= 1) return { scheduled: false, reason: "MAX_ONE_REMINDER_REACHED" };
  if (conv.controlMode === "HUMAN") return { scheduled: false, reason: "HUMAN_TAKEOVER_ACTIVE" };
  if (["RESOLVED", "CLOSED", "OPTED_OUT", "NEEDS_HUMAN"].includes(conv.state)) {
    return { scheduled: false, reason: "CONVERSATION_NOT_ELIGIBLE" };
  }

  const env = getEnv();
  const compliance = evaluateVoiceComplianceGate({
    env,
    brandConfig: params.brandConfig,
    checkCallingWindow: false,
  });
  const channel = resolveReminderChannel(
    params.brandConfig,
    env.VOICE_FALLBACK_ENABLED,
    env.VOICE_PROVIDER === "mock" ? env.VOICE_FALLBACK_ENABLED : compliance.allowed,
  );

  const runAt = new Date(Date.now() + delayMinutes * 60_000);
  await prisma.backgroundJob.upsert({
    where: { dedupeKey: `reminder:${params.conversationId}` },
    update: {},
    create: {
      jobType: channel === "VOICE" ? "VOICE_REMINDER" : "CONVERSATION_REMINDER",
      dedupeKey: `reminder:${params.conversationId}`,
      shipmentId: params.shipmentId,
      ndrEventId: params.ndrEventId,
      payloadJson: { conversationId: params.conversationId, channel },
      priority: 50,
      runAt,
    },
  });

  return { scheduled: true, channel, runAt };
}

export async function cancelPendingReminders(
  prisma: PrismaClient,
  conversationId: string,
  reason: string,
): Promise<number> {
  const result = await prisma.backgroundJob.updateMany({
    where: {
      dedupeKey: `reminder:${conversationId}`,
      status: "PENDING",
    },
    data: {
      status: "CANCELLED",
      lastError: reason.slice(0, 200),
    },
  });
  return result.count;
}
