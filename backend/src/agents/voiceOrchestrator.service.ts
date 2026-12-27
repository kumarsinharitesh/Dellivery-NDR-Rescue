import type { PrismaClient } from "@prisma/client";
import type { ConversationOrchestrator } from "./conversationOrchestrator.service.js";
import { getSpeechRetryPrompt, isSpokenStopRequest } from "./voiceSafety.js";
import type { SupportedLanguage } from "../integrations/sarvam/schemas.js";
import type { TranscriptEvent } from "../integrations/sarvam/speech/stt.client.js";
import { recordTimelineEvent } from "../services/timeline.service.js";

export interface VoiceTurnOutput {
  shouldSpeak: boolean;
  textToSpeak: string | null;
  shouldHangUp: boolean;
  escalatedToHuman: boolean;
  bargeInOnly?: boolean;
}

/**
 * Voice turn adapter that REUSES Phase 3 `ConversationOrchestrator` directly.
 * - Partial transcripts trigger barge-in signal ONLY (never mutate TMS or state!).
 * - Silence / repeated recognition failure routes politely to NEEDS_HUMAN.
 * - Spoken STOP immediately invokes OptOutService via orchestrator and ends the call.
 * - Respects active human takeover (halts AI voice output).
 */
export class VoiceConversationAdapter {
  private failedRecognitionCount = 0;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly orchestrator: ConversationOrchestrator,
  ) {}

  async handleTranscriptEvent(params: {
    voiceCallId: string;
    conversationId: string;
    event: TranscriptEvent;
    fallbackLanguage: SupportedLanguage;
    utteranceId?: string;
    correlationId?: string;
  }): Promise<VoiceTurnOutput> {
    // Never execute reasoning or mutations from partial transcripts
    if (params.event.type === "partial") {
      return {
        shouldSpeak: false,
        textToSpeak: null,
        shouldHangUp: false,
        escalatedToHuman: false,
        bargeInOnly: true,
      };
    }

    const text = params.event.text.trim();
    if (!text) {
      return this.handleRecognitionFailure(params.voiceCallId, params.conversationId, params.fallbackLanguage);
    }

    this.failedRecognitionCount = 0;

    // Check active human takeover before invoking AI
    const conv = await this.prisma.conversation.findUnique({
      where: { id: params.conversationId },
      select: { controlMode: true, ndrEventId: true, ndrEvent: { select: { shipmentId: true } } },
    });
    if (!conv || conv.controlMode === "HUMAN") {
      return {
        shouldSpeak: false,
        textToSpeak: null,
        shouldHangUp: true,
        escalatedToHuman: true,
      };
    }

    // Immediate spoken STOP detection (never rely solely on LLM!)
    const effectiveMessage = isSpokenStopRequest(text) ? "STOP" : text;
    const result = await this.orchestrator.handleCustomerMessage({
      conversationId: params.conversationId,
      messageText: effectiveMessage,
      externalMsgId: params.utteranceId,
      correlationId: params.correlationId,
    });

    const shouldHangUp =
      result.state === "OPTED_OUT" ||
      result.state === "CLOSED" ||
      result.state === "RESOLVED" ||
      result.state === "NEEDS_HUMAN";

    return {
      shouldSpeak: Boolean(result.replyText),
      textToSpeak: result.replyText,
      shouldHangUp,
      escalatedToHuman: result.state === "NEEDS_HUMAN",
    };
  }

  async handleRecognitionFailure(
    voiceCallId: string,
    conversationId: string,
    language: SupportedLanguage,
  ): Promise<VoiceTurnOutput> {
    this.failedRecognitionCount += 1;
    if (this.failedRecognitionCount <= 1) {
      return {
        shouldSpeak: true,
        textToSpeak: getSpeechRetryPrompt(language),
        shouldHangUp: false,
        escalatedToHuman: false,
      };
    }

    const conv = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { ndrEvent: true },
    });
    if (conv) {
      await this.prisma.conversation.update({
        where: { id: conv.id },
        data: { state: "NEEDS_HUMAN" },
      });
      await this.prisma.ndrEvent.update({
        where: { id: conv.ndrEventId },
        data: { state: "NEEDS_HUMAN" },
      });
      await recordTimelineEvent(this.prisma, {
        shipmentId: conv.ndrEvent.shipmentId,
        ndrEventId: conv.ndrEventId,
        dedupeKey: `voice-stt-escalate:${voiceCallId}`,
        eventType: "VOICE_ESCALATED_HUMAN",
        actorType: "SYSTEM",
        summary: "Voice recognition failed repeatedly; handed to human operations",
        payload: { voiceCallId },
      });
    }

    return {
      shouldSpeak: true,
      textToSpeak:
        "I am sorry, I am still having trouble hearing you. Our support team will follow up shortly. Goodbye.",
      shouldHangUp: true,
      escalatedToHuman: true,
    };
  }
}
