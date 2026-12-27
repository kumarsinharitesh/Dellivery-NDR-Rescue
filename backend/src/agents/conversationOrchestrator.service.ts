import type { ConversationState, OutcomeAction, Prisma, PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { getEnv } from "../config/env.js";
import { sseHub } from "../events/sseHub.js";
import type { SarvamClient } from "../integrations/sarvam/client.js";
import { SarvamApiError } from "../integrations/sarvam/client.js";
import {
  GOLD_TO_PRISMA_OUTCOME,
  type AgentDecision,
  type SupportedLanguage,
} from "../integrations/sarvam/schemas.js";
import type { TmsClient } from "../integrations/tms/client.js";
import type { OptOutService } from "../services/optOut.service.js";
import { recordTimelineEvent } from "../services/timeline.service.js";
import { decryptPii, encryptPii } from "../utils/crypto.js";
import { deriveTrackingCode, hashTrackingCode } from "../utils/trackingCode.js";
import { BadRequestError, ConflictError, NotFoundError } from "../utils/errors.js";
import { logger } from "../utils/logger.js";
import { validateReattemptRequest, sanitizeModelProposedDate } from "../validators/reattempt.validator.js";
import {
  containsBannedPromise,
  getNoPromiseFallback,
  getOptOutConfirmation,
  getPoliteClosure,
  getSafeClarificationFallback,
  getSecureAddressFormPrompt,
  getTmsFailureSupportFallback,
  isHumanEscalationRequest,
  isImmediateStopCommand,
  isLikelyAbusive,
  isPromiseSeekingMessage,
  sanitizeCustomerTextForLlm,
} from "./conversationSafety.service.js";
import { assertValidStateTransition, isTerminalConversationState } from "./conversationState.service.js";
import {
  detectLanguageFromMessage,
  normalizeTmsLanguageHint,
  resolveAuthoritativeLanguage,
} from "./languageDetection.service.js";
import { recordModelUsage } from "./modelUsage.service.js";
import type { OutcomeExecutorService, ProposedAction } from "./outcomeExecutor.service.js";
import { buildSarvamMessages } from "./promptBuilder.service.js";
import { cancelPendingReminders, scheduleSingleReminderIfConfigured } from "./reminder.service.js";

export interface StartConversationResult {
  conversationId: string;
  conversationToken: string;
  state: ConversationState;
  created: boolean;
}

export interface HandleTurnResult {
  conversationId: string;
  duplicate: boolean;
  state: ConversationState;
  replyText: string | null;
  pausedForHuman: boolean;
  outcome: OutcomeAction | null;
  language: SupportedLanguage | null;
}

function getBrandAllowedActions(brandConfig: {
  allowPrepaidSwitch: boolean;
  allowAddressUpdate: boolean;
} | null): string[] {
  const actions = ["reattempt", "rto", "opt_out", "close_politely", "redirect", "no_promise"];
  if (!brandConfig || brandConfig.allowAddressUpdate) actions.push("address_update");
  if (!brandConfig || brandConfig.allowPrepaidSwitch) actions.push("prepaid");
  return actions;
}

function getGreetingForReason(language: SupportedLanguage): string {
  switch (language) {
    case "hinglish":
      return "Namaste! Aapka COD order deliver nahi ho paaya. Kya aap bata sakte hain ki delivery kab karwani hai ya aapko kya madad chahiye?";
    case "hindi":
      return "नमस्ते! आपका COD ऑर्डर डिलीवर नहीं हो पाया। कृपया बताएं कि आप डिलीवरी कब करवाना चाहते हैं या हम कैसे मदद करें?";
    case "tamil":
      return "வணக்கம்! உங்கள் COD ஆர்டர் டெலிவரி செய்ய முடியவில்லை. டெலிவரி எப்போது வசதியாக இருக்கும் என்பதைத் தெரிவிக்கவும்.";
    default:
      return "Hello! We could not complete your COD delivery attempt. Please let us know how you would like to proceed.";
  }
}

function formatTokenNote(language: SupportedLanguage, trackingCode: string): string {
  switch (language) {
    case "hinglish":
      return `\n\nKripya apna token number ${trackingCode} note kar lein — homepage par ise daalkar aap kabhi bhi apna order status aur reply track kar sakte hain.`;
    case "hindi":
      return `\n\nकृपया अपना टोकन नंबर ${trackingCode} नोट कर लें — होमपेज पर इसे डालकर आप कभी भी अपना ऑर्डर स्टेटस और रिप्लाई ट्रैक कर सकते हैं।`;
    case "tamil":
      return `\n\nஉங்கள் டோக்கன் எண் ${trackingCode} ஐ குறித்து வைத்துக்கொள்ளவும் — முகப்புப் பக்கத்தில் இதை உள்ளிட்டு எப்போது வேண்டுமானாலும் உங்கள் ஆர்டர் நிலையைப் பார்க்கலாம்.`;
    default:
      return `\n\nPlease note your token number ${trackingCode} — enter it anytime on the Dellivery homepage to track your order and replies.`;
  }
}

export class ConversationOrchestrator {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly sarvamClient: SarvamClient,
    private readonly outcomeExecutor: OutcomeExecutorService,
    private readonly optOutService: OptOutService,
    private readonly tmsClient: TmsClient,
  ) {}

  async startConversationForNdr(ndrEventId: string): Promise<StartConversationResult> {
    const env = getEnv();
    const ndr = await this.prisma.ndrEvent.findUnique({
      where: { id: ndrEventId },
      include: {
        shipment: { include: { brandConfig: true } },
        conversation: true,
      },
    });
    if (!ndr) throw new NotFoundError("NDR event not found");

    if (ndr.conversation) {
      const trackingCode = deriveTrackingCode(ndr.conversation.id, env.CUSTOMER_TOKEN_SECRET);
      const tokenHash = hashTrackingCode(trackingCode, env.CUSTOMER_TOKEN_SECRET);
      await this.prisma.conversation.update({
        where: { id: ndr.conversation.id },
        data: { tokenHash },
      });
      return {
        conversationId: ndr.conversation.id,
        conversationToken: trackingCode,
        state: ndr.conversation.state,
        created: false,
      };
    }

    const optOut = await this.prisma.optOut.findUnique({
      where: {
        tenantKey_phoneHash: {
          tenantKey: ndr.shipment.tenantKey,
          phoneHash: ndr.shipment.customerPhoneHash,
        },
      },
    });
    if (optOut) {
      throw new ConflictError("Cannot start outreach for a permanently opted-out customer");
    }

    const langHint = normalizeTmsLanguageHint(
      ndr.preferredLanguage ?? ndr.shipment.brandConfig?.preferredLanguage,
    );
    const convId = crypto.randomUUID();
    const trackingCode = deriveTrackingCode(convId, env.CUSTOMER_TOKEN_SECRET);
    const tokenHash = hashTrackingCode(trackingCode, env.CUSTOMER_TOKEN_SECRET);
    const greeting = getGreetingForReason(langHint.language);

    const created = await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.create({
        data: {
          id: convId,
          ndrEventId: ndr.id,
          tokenHash,
          state: "WAITING_CUSTOMER",
          detectedLanguage: langHint.language,
          script: langHint.script,
        },
      });
      await tx.message.create({
        data: {
          conversationId: conv.id,
          externalMsgId: `greeting:${conv.id}`,
          direction: "OUTBOUND",
          senderType: "AI_AGENT",
          channel: "CHAT",
          bodyRedacted: greeting,
          bodyEnc: encryptPii(greeting, env.APP_ENCRYPTION_KEY),
          language: langHint.language,
        },
      });
      await tx.ndrEvent.update({
        where: { id: ndr.id },
        data: { state: "CONTACTED" },
      });
      await recordTimelineEvent(tx, {
        shipmentId: ndr.shipment.id,
        ndrEventId: ndr.id,
        dedupeKey: `conversation-started:${conv.id}`,
        eventType: "CONVERSATION_STARTED",
        actorType: "AI_AGENT",
        summary: `Customer conversation started (${langHint.language})`,
        payload: { conversationId: conv.id, language: langHint.language },
      });
      return conv;
    });

    await scheduleSingleReminderIfConfigured(this.prisma, {
      conversationId: created.id,
      shipmentId: ndr.shipment.id,
      ndrEventId: ndr.id,
      brandConfig: ndr.shipment.brandConfig,
    });

    sseHub.publish("ops", "conversation.started", {
      conversationId: created.id,
      ndrId: ndr.ndrId,
      state: created.state,
    });

    return {
      conversationId: created.id,
      conversationToken: trackingCode,
      state: created.state,
      created: true,
    };
  }

  /**
   * Serialized, idempotent inbound turn orchestration enforcing PII redaction,
   * STOP bypass, human takeover pause, Sarvam 105B structured output, Zod validation,
   * mandatory confirmation, and Phase 2 idempotent TMS write-back.
   */
  async handleCustomerMessage(input: {
    conversationId: string;
    messageText: string;
    externalMsgId?: string;
    correlationId?: string;
    now?: Date;
  }): Promise<HandleTurnResult> {
    const env = getEnv();
    const rawText = input.messageText.trim();
    if (!rawText) throw new BadRequestError("Message text cannot be empty");

    // 1. Acquire transaction-scoped advisory lock hashed from conversationId to serialize concurrent turns
    const lockKey = crypto
      .createHash("sha256")
      .update(input.conversationId)
      .digest()
      .readInt32BE(0);

    return this.prisma.$transaction(
      async (tx): Promise<HandleTurnResult> => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lockKey})`;

        const conversation = await tx.conversation.findUnique({
          where: { id: input.conversationId },
          include: {
            ndrEvent: {
              include: {
                shipment: { include: { brandConfig: true } },
              },
            },
            outcome: true,
          },
        });
        if (!conversation) throw new NotFoundError("Conversation not found");

        // 2. Deduplicate inbound message using existing unique (conversationId, externalMsgId)
        if (input.externalMsgId) {
          const dup = await tx.message.findUnique({
            where: {
              conversationId_externalMsgId: {
                conversationId: conversation.id,
                externalMsgId: input.externalMsgId,
              },
            },
          });
          if (dup) {
            return {
              conversationId: conversation.id,
              duplicate: true,
              state: conversation.state,
              replyText: null,
              pausedForHuman: conversation.controlMode === "HUMAN",
              outcome: conversation.outcome?.action ?? null,
              language: (conversation.detectedLanguage as SupportedLanguage) ?? null,
            };
          }
        }

        // 3. Detect language from actual message script (overrides stale TMS preference)
        const lang = detectLanguageFromMessage(
          rawText,
          conversation.ndrEvent.preferredLanguage ?? conversation.detectedLanguage,
        );
        const sanitized = sanitizeCustomerTextForLlm(rawText);

        // 4. Persist incoming message encrypted (and redacted copy for safe views)
        await tx.message.create({
          data: {
            conversationId: conversation.id,
            externalMsgId: input.externalMsgId ?? null,
            direction: "INBOUND",
            senderType: "CUSTOMER",
            channel: "CHAT",
            bodyRedacted: sanitized.redactedText,
            bodyEnc: encryptPii(rawText, env.APP_ENCRYPTION_KEY),
            language: lang.language,
            metadataJson: {
              wasRedacted: sanitized.wasRedacted,
              containsPincode: sanitized.containsPincode,
              containsPotentialAddress: sanitized.containsPotentialAddress,
            },
          },
        });

        await tx.conversation.update({
          where: { id: conversation.id },
          data: {
            lastCustomerMsgAt: new Date(),
            detectedLanguage: lang.language,
            script: lang.script,
          },
        });

        // Cancel pending single reminder immediately on customer reply
        await tx.backgroundJob.updateMany({
          where: { dedupeKey: `reminder:${conversation.id}`, status: "PENDING" },
          data: { status: "CANCELLED", lastError: "Customer replied before reminder" },
        });

        // 5. Check terminal state / permanent phone opt-out
        const existingOptOut = await tx.optOut.findUnique({
          where: {
            tenantKey_phoneHash: {
              tenantKey: conversation.ndrEvent.shipment.tenantKey,
              phoneHash: conversation.ndrEvent.shipment.customerPhoneHash,
            },
          },
        });
        if (existingOptOut || conversation.state === "OPTED_OUT") {
          return {
            conversationId: conversation.id,
            duplicate: false,
            state: "OPTED_OUT",
            replyText: null,
            pausedForHuman: false,
            outcome: "OPT_OUT",
            language: lang.language,
          };
        }

        if (isTerminalConversationState(conversation.state)) {
          return {
            conversationId: conversation.id,
            duplicate: false,
            state: conversation.state,
            replyText: null,
            pausedForHuman: false,
            outcome: conversation.outcome?.action ?? null,
            language: lang.language,
          };
        }

        // 6. Human takeover pause OR sticky NEEDS_HUMAN queue — NEVER let AI overwrite NEEDS_HUMAN
        if (conversation.controlMode === "HUMAN" || conversation.state === "NEEDS_HUMAN") {
          sseHub.publish("ops", "conversation.customer_message", {
            conversationId: conversation.id,
            pausedForHuman: conversation.controlMode === "HUMAN",
            needsHuman: true,
          });
          if (conversation.state === "NEEDS_HUMAN") {
            sseHub.publish("ops", "takeover.needed", { conversationId: conversation.id });
          }
          // Allow explicit STOP even while escalated!
          if (isImmediateStopCommand(rawText)) {
            const reply = getOptOutConfirmation(lang.language);
            await this.persistOutbound(tx, conversation.id, reply, lang.language, "OPT_OUT");
            await this.upsertOutcome(tx, conversation.id, "OPT_OUT", "Customer sent STOP command", {}, false);
            return {
              conversationId: conversation.id,
              duplicate: false,
              state: "OPTED_OUT",
              replyText: reply,
              pausedForHuman: false,
              outcome: "OPT_OUT",
              language: lang.language,
            };
          }
          const waitingReply =
            conversation.controlMode === "HUMAN"
              ? null
              : lang.language === "hinglish"
                ? "Aapka message hamari support team ke paas hai. Ek specialist jald yahan reply karenge."
                : lang.language === "hindi"
                  ? "आपका संदेश हमारी सपोर्ट टीम के पास है। एक विशेषज्ञ जल्द ही यहाँ उत्तर देंगे।"
                  : lang.language === "tamil"
                    ? "உங்கள் செய்தி எங்கள் ஆதரவுக் குழுவிடம் உள்ளது. ஒரு நிபுணர் விரைவில் இங்கே பதிலளிப்பார்."
                    : "Our support team has your message and a specialist will reply right here shortly.";
          if (waitingReply) {
            await this.persistOutbound(tx, conversation.id, waitingReply, lang.language, "NEEDS_HUMAN");
          }
          return {
            conversationId: conversation.id,
            duplicate: false,
            state: conversation.state,
            replyText: waitingReply,
            pausedForHuman: true,
            outcome: conversation.outcome?.action ?? null,
            language: lang.language,
          };
        }

        // 7. Highest-priority deterministic STOP bypass (zero LLM call!)
        if (isImmediateStopCommand(rawText)) {
          const reply = getOptOutConfirmation(lang.language);
          await this.persistOutbound(tx, conversation.id, reply, lang.language, "OPT_OUT");
          await this.upsertOutcome(tx, conversation.id, "OPT_OUT", "Customer sent STOP command", {}, false);
          return {
            conversationId: conversation.id,
            duplicate: false,
            state: "OPTED_OUT",
            replyText: reply,
            pausedForHuman: false,
            outcome: "OPT_OUT",
            language: lang.language,
          };
        }

        // Return placeholder to run external I/O (OptOut TMS, Sarvam 105B, TMS writes) outside advisory lock?
        // Actually keep lock ONLY if needed, or return decision context cleanly.
        return {
          conversationId: conversation.id,
          duplicate: false,
          state: conversation.state,
          replyText: "__CONTINUE_EXTERNAL__",
          pausedForHuman: false,
          outcome: null,
          language: lang.language,
        };
      },
      { timeout: 10_000 },
    ).then(async (gate) => {
      if (gate.duplicate || gate.pausedForHuman) return gate;

      // If STOP was triggered inside tx, execute permanent opt-out + AWB-scoped TMS opt-out now
      if (gate.outcome === "OPT_OUT") {
        const conv = await this.prisma.conversation.findUniqueOrThrow({
          where: { id: gate.conversationId },
          include: { ndrEvent: true },
        });
        await this.optOutService.recordStopOptOut({
          shipmentId: conv.ndrEvent.shipmentId,
          ndrEventId: conv.ndrEventId,
          conversationId: conv.id,
          correlationId: input.correlationId,
        });
        sseHub.publish("ops", "conversation.opted_out", { conversationId: conv.id });
        return gate;
      }

      if (gate.replyText !== "__CONTINUE_EXTERNAL__") {
        return gate;
      }

      return this.processWithSarvamAndExecute(input, gate.language ?? "english");
    });
  }

  private async processWithSarvamAndExecute(
    input: {
      conversationId: string;
      messageText: string;
      correlationId?: string;
      now?: Date;
    },
    detectedLangHint: SupportedLanguage,
  ): Promise<HandleTurnResult> {
    const conversation = await this.prisma.conversation.findUniqueOrThrow({
      where: { id: input.conversationId },
      include: {
        ndrEvent: {
          include: {
            shipment: { include: { brandConfig: true } },
          },
        },
        messages: {
          orderBy: { createdAt: "desc" },
          take: 12,
          select: { direction: true, bodyRedacted: true },
        },
      },
    });

    // Double-check takeover before spending LLM tokens
    if (conversation.controlMode === "HUMAN") {
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: conversation.state,
        replyText: null,
        pausedForHuman: true,
        outcome: null,
        language: detectedLangHint,
      };
    }

    const sanitizedLatest = sanitizeCustomerTextForLlm(input.messageText);
    const lang = detectLanguageFromMessage(
      input.messageText,
      conversation.ndrEvent.preferredLanguage ?? detectedLangHint,
    );

    // Deterministic abuse fast-path protection (still calm, polite close, zero TMS write)
    if (isLikelyAbusive(input.messageText)) {
      const reply = getPoliteClosure(lang.language);
      await this.finalizeNoWriteOutcome(conversation.id, conversation.state, "CLOSED", "CLOSE_POLITELY", reply, lang.language, "Abusive message closed politely");
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "CLOSED",
        replyText: reply,
        pausedForHuman: false,
        outcome: "CLOSE_POLITELY",
        language: lang.language,
      };
    }

    // Deterministic human escalation request (always lands live in /ops/handover)
    if (isHumanEscalationRequest(input.messageText)) {
      const reply =
        lang.language === "hinglish"
          ? "Zaroor! Main aapko hamari Dellivery support team se connect kar raha hoon. Ek specialist jald yahan reply karenge."
          : lang.language === "hindi"
            ? "ज़रूर! मैं आपको हमारी डेलीवरी सपोर्ट टीम से जोड़ रहा हूँ। एक विशेषज्ञ जल्द ही यहाँ उत्तर देंगे।"
            : lang.language === "tamil"
              ? "நிச்சயமாக! எங்கள் ஆதரவுக் குழுவுடன் உங்களை இணைக்கிறேன். ஒரு நிபுணர் விரைவில் பதிலளிப்பார்."
              : "Of course! I have routed your conversation to our Dellivery support team. A specialist will reply right here shortly.";
      const finalReply = await this.finalizeNoWriteOutcome(
        conversation.id,
        conversation.state,
        "NEEDS_HUMAN",
        "NO_REPLY",
        reply,
        lang.language,
        "Customer requested human support",
      );
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "NEEDS_HUMAN",
        replyText: finalReply,
        pausedForHuman: false,
        outcome: null,
        language: lang.language,
      };
    }

    // Build bounded PII-free prompt history (excluding just-inserted inbound msg at index 0)
    const priorHistory = conversation.messages
      .slice(1)
      .reverse()
      .map((m) => ({
        role: m.direction === "INBOUND" ? ("user" as const) : ("assistant" as const),
        content: m.bodyRedacted,
      }));

    const proposedAction = (conversation.proposedActionJson ?? null) as ProposedAction | null;
    const collectedSlots = (conversation.collectedSlotsJson ?? {}) as Record<string, unknown>;

    const messages = buildSarvamMessages({
      ndrReason: conversation.ndrEvent.reasonCode,
      language: lang.language,
      script: lang.script,
      conversationState: conversation.state,
      attemptNo: conversation.ndrEvent.attemptNo,
      brandName: conversation.ndrEvent.shipment.brand,
      city: conversation.ndrEvent.shipment.addressCity,
      codAmountInr: conversation.ndrEvent.shipment.codAmountInr,
      addressFormComplete: Boolean(collectedSlots.addressFormComplete),
      pincodeVerified: Boolean(collectedSlots.pincodeVerified),
      hasProposedAction: Boolean(proposedAction),
      proposedActionSummary: proposedAction ? proposedAction.type : null,
      allowedActions: getBrandAllowedActions(conversation.ndrEvent.shipment.brandConfig),
      brandTone: conversation.ndrEvent.shipment.brandConfig?.brandTone ?? "warm_concise",
      greetingStyle: conversation.ndrEvent.shipment.brandConfig?.greetingStyle,
      summaryRedacted: conversation.summaryRedacted,
      recentHistory: priorHistory,
      latestCustomerTextRedacted: sanitizedLatest.redactedText,
      now: input.now,
    });

    // Call Sarvam 105B exclusively
    let decision: AgentDecision;
    try {
      const sarvamRes = await this.sarvamClient.generateDecision(messages, {
        correlationId: input.correlationId,
      });
      decision = sarvamRes.decision;

      await recordModelUsage(this.prisma, {
        conversationId: conversation.id,
        shipmentId: conversation.ndrEvent.shipmentId,
        model: sarvamRes.model,
        operation: "conversation_turn",
        usage: sarvamRes.usage,
        usageReported: sarvamRes.usageReported,
        latencyMs: sarvamRes.latencyMs,
        success: true,
        piiRedactedVerified: true,
      });
    } catch (err) {
      const apiErr = err instanceof SarvamApiError ? err : null;
      await recordModelUsage(this.prisma, {
        conversationId: conversation.id,
        shipmentId: conversation.ndrEvent.shipmentId,
        model: "sarvam-105b",
        operation: "conversation_turn",
        usage: apiErr?.usage ?? null,
        usageReported: Boolean(apiErr?.usage),
        latencyMs: apiErr?.latencyMs ?? 0,
        success: false,
        errorCode: apiErr?.kind ?? "UNEXPECTED_ERROR",
        piiRedactedVerified: true,
      });
      logger.warn("Sarvam 105B call failed; routing conversation to NEEDS_HUMAN safely", {
        conversationId: conversation.id,
        errorKind: apiErr?.kind ?? "UNEXPECTED_ERROR",
      });
      const fallbackReply = getSafeClarificationFallback(lang.language);
      await this.finalizeNoWriteOutcome(
        conversation.id,
        conversation.state,
        "NEEDS_HUMAN",
        "NO_REPLY",
        fallbackReply,
        lang.language,
        `Escalated due to Sarvam failure (${apiErr?.kind ?? "ERROR"})`,
      );
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "NEEDS_HUMAN",
        replyText: fallbackReply,
        pausedForHuman: false,
        outcome: null,
        language: lang.language,
      };
    }

    // Re-apply deterministic language/script & date guards over Sarvam's output
    const authLang = resolveAuthoritativeLanguage(
      input.messageText,
      decision.detected_language,
      decision.script,
      conversation.ndrEvent.preferredLanguage,
    );
    decision = {
      ...decision,
      detected_language: authLang.language,
      script: authLang.script,
    };

    if (decision.requested_date !== null || decision.suggested_outcome === "reattempt") {
      const safeDate = sanitizeModelProposedDate(
        decision.requested_date,
        input.messageText,
        input.now,
      );
      if (safeDate.rejectedReason) {
        logger.warn("Rejected hallucinated/invalid LLM date deterministically", {
          conversationId: conversation.id,
          rejectedReason: safeDate.rejectedReason,
        });
      }
      // Keep Sarvam's prose response aligned with backend-authoritative IST date
      let syncedReply = decision.response_text;
      if (safeDate.date && decision.requested_date && decision.requested_date !== safeDate.date) {
        syncedReply = syncedReply.replaceAll(decision.requested_date, safeDate.date);
      }
      if (safeDate.date) {
        const wrongIsoMatch = syncedReply.match(/\b20\d{2}-\d{2}-\d{2}\b/);
        if (wrongIsoMatch && wrongIsoMatch[0] !== safeDate.date) {
          syncedReply = syncedReply.replaceAll(wrongIsoMatch[0], safeDate.date);
        }
      }
      decision = {
        ...decision,
        requested_date: safeDate.date,
        response_text: syncedReply,
      };
    }

    // Guard against LLM falsely turning "I no longer need the order" into permanent SMS OPT_OUT
    const customerAskedToStopMsgs =
      isImmediateStopCommand(input.messageText) ||
      /\b(stop|unsubscribe|opt[- ]?out|no more messages|don't message|stop messaging|message mat|msg mat|sms band|whatsapp band)\b|मैसेज बंद|रोको|நிறுத்து/i.test(
        input.messageText,
      );

    // Re-apply deterministic guardrails over Sarvam's decision
    if ((decision.stop_requested || decision.suggested_outcome === "opt_out") && customerAskedToStopMsgs) {
      const reply = getOptOutConfirmation(decision.detected_language);
      await this.optOutService.recordStopOptOut({
        shipmentId: conversation.ndrEvent.shipmentId,
        ndrEventId: conversation.ndrEventId,
        conversationId: conversation.id,
        correlationId: input.correlationId,
      });
      await this.persistOutbound(this.prisma, conversation.id, reply, decision.detected_language, "OPT_OUT");
      await this.upsertOutcome(this.prisma, conversation.id, "OPT_OUT", "Model detected opt-out", {}, false);
      sseHub.publish("ops", "conversation.opted_out", { conversationId: conversation.id });
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "OPTED_OUT",
        replyText: reply,
        pausedForHuman: false,
        outcome: "OPT_OUT",
        language: decision.detected_language,
      };
    }

    if ((decision.stop_requested || decision.suggested_outcome === "opt_out") && !customerAskedToStopMsgs) {
      // Customer refused the order, NOT messaging — stage RTO confirmation instead of permanent opt-out
      decision = {
        ...decision,
        stop_requested: false,
        suggested_outcome: "rto",
        information_complete: true,
        response_text:
          decision.detected_language === "hinglish"
            ? "Samajh gaya. Kya aap confirm karenge ki hum is order ko seller ko return (RTO) kar dein?"
            : decision.detected_language === "hindi"
              ? "समझ गया। क्या आप पुष्टि करेंगे कि हम इस ऑर्डर को वापस (RTO) भेज दें?"
              : decision.detected_language === "tamil"
                ? "புரிந்தது. இந்த ஆர்டரை விற்பனையாளருக்குத் திருப்பி அனுப்ப (RTO) உறுதி செய்கிறீர்களா?"
                : "Understood — would you like us to confirm returning this order to the seller?",
      };
    }

    if (decision.abusive_content || decision.suggested_outcome === "close_politely") {
      const reply = getPoliteClosure(decision.detected_language);
      await this.finalizeNoWriteOutcome(
        conversation.id,
        conversation.state,
        "CLOSED",
        "CLOSE_POLITELY",
        reply,
        decision.detected_language,
        "Abusive content closed politely (no TMS write)",
      );
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "CLOSED",
        replyText: reply,
        pausedForHuman: false,
        outcome: "CLOSE_POLITELY",
        language: decision.detected_language,
      };
    }

    const replyContainsBannedPromise = containsBannedPromise(decision.response_text);
    const customerAskedForPromise = isPromiseSeekingMessage(input.messageText);

    if (replyContainsBannedPromise || (decision.suggested_outcome === "no_promise" && customerAskedForPromise)) {
      const reply = getNoPromiseFallback(decision.detected_language);
      await this.transitionAndPersist(
        conversation.id,
        conversation.state,
        "WAITING_CUSTOMER",
        reply,
        decision.detected_language,
        "NO_PROMISE",
      );
      await this.upsertOutcome(
        this.prisma,
        conversation.id,
        "NO_PROMISE",
        "Blocked unauthorized discount/refund/free-delivery promise",
        {},
        false,
      );
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "WAITING_CUSTOMER",
        replyText: reply,
        pausedForHuman: false,
        outcome: "NO_PROMISE",
        language: decision.detected_language,
      };
    }

    // If Sarvam mistakenly emitted suggested_outcome='no_promise' on a harmless turn (e.g. "hi"),
    // preserve Sarvam's actual context-aware response_text instead of overwriting it!
    if (decision.suggested_outcome === "no_promise" && !customerAskedForPromise) {
      await this.transitionAndPersist(
        conversation.id,
        conversation.state,
        "WAITING_CUSTOMER",
        decision.response_text,
        decision.detected_language,
        "CONTINUE",
      );
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "WAITING_CUSTOMER",
        replyText: decision.response_text,
        pausedForHuman: false,
        outcome: null,
        language: decision.detected_language,
      };
    }

    if (decision.off_topic || decision.suggested_outcome === "redirect") {
      await this.transitionAndPersist(
        conversation.id,
        conversation.state,
        "WAITING_CUSTOMER",
        decision.response_text,
        decision.detected_language,
        "REDIRECT",
      );
      await this.upsertOutcome(
        this.prisma,
        conversation.id,
        "REDIRECT",
        "Redirected off-topic message back to delivery",
        {},
        false,
      );
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "WAITING_CUSTOMER",
        replyText: decision.response_text,
        pausedForHuman: false,
        outcome: "REDIRECT",
        language: decision.detected_language,
      };
    }

    // If customer typed potential address/pincode in free text, direct them to secure form (no PII to LLM)
    if (
      conversation.ndrEvent.reasonCode === "ADDRESS_ISSUE" ||
      decision.suggested_outcome === "address_update"
    ) {
      if (sanitizedLatest.containsPotentialAddress || sanitizedLatest.containsPincode || !collectedSlots.addressFormComplete) {
        const reply = getSecureAddressFormPrompt(decision.detected_language);
        await this.transitionAndPersist(
          conversation.id,
          conversation.state,
          "COLLECTING_ADDRESS",
          reply,
          decision.detected_language,
          "ADDRESS_UPDATE",
        );
        return {
          conversationId: conversation.id,
          duplicate: false,
          state: "COLLECTING_ADDRESS",
          replyText: reply,
          pausedForHuman: false,
          outcome: "ADDRESS_UPDATE",
          language: decision.detected_language,
        };
      }
    }

    if (decision.needs_human) {
      await this.finalizeNoWriteOutcome(
        conversation.id,
        conversation.state,
        "NEEDS_HUMAN",
        GOLD_TO_PRISMA_OUTCOME[decision.suggested_outcome],
        decision.response_text,
        decision.detected_language,
        "Routed to human operator",
      );
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "NEEDS_HUMAN",
        replyText: decision.response_text,
        pausedForHuman: false,
        outcome: GOLD_TO_PRISMA_OUTCOME[decision.suggested_outcome],
        language: decision.detected_language,
      };
    }

    // Handle explicit customer confirmation on an existing proposed action
    if (conversation.state === "AWAITING_CONFIRMATION" && decision.customer_confirmation && proposedAction) {
      return this.confirmAndExecuteProposal({
        conversationId: conversation.id,
        language: decision.detected_language,
        correlationId: input.correlationId,
        now: input.now,
      });
    }

    // Stage REATTEMPT proposal when date + slot are provided and valid in IST
    if (decision.suggested_outcome === "reattempt") {
      if (decision.requested_date && decision.requested_slot) {
        try {
          const valid = validateReattemptRequest(
            {
              date: decision.requested_date,
              slot: decision.requested_slot,
              note: "Customer confirmed availability via chat",
            },
            input.now,
          );
          const proposal: ProposedAction = { type: "REATTEMPT", ...valid };
          await this.prisma.conversation.update({
            where: { id: conversation.id },
            data: {
              proposedActionJson: proposal as Prisma.InputJsonValue,
              collectedSlotsJson: { ...collectedSlots, ...valid } as Prisma.InputJsonValue,
            },
          });
          await this.transitionAndPersist(
            conversation.id,
            conversation.state,
            "AWAITING_CONFIRMATION",
            decision.response_text,
            decision.detected_language,
            "REATTEMPT",
          );
          return {
            conversationId: conversation.id,
            duplicate: false,
            state: "AWAITING_CONFIRMATION",
            replyText: decision.response_text,
            pausedForHuman: false,
            outcome: "REATTEMPT",
            language: decision.detected_language,
          };
        } catch (err) {
          // Date failed authoritative IST/Sunday validation — ask customer for a valid date
          const reasonMsg = err instanceof Error ? err.message : "Invalid delivery date";
          await this.transitionAndPersist(
            conversation.id,
            conversation.state,
            "COLLECTING_SLOT",
            `${decision.response_text} (${reasonMsg})`.slice(0, 900),
            decision.detected_language,
            "REATTEMPT",
          );
          return {
            conversationId: conversation.id,
            duplicate: false,
            state: "COLLECTING_SLOT",
            replyText: decision.response_text,
            pausedForHuman: false,
            outcome: "REATTEMPT",
            language: decision.detected_language,
          };
        }
      }

      await this.transitionAndPersist(
        conversation.id,
        conversation.state,
        "COLLECTING_SLOT",
        decision.response_text,
        decision.detected_language,
        "REATTEMPT",
      );
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "COLLECTING_SLOT",
        replyText: decision.response_text,
        pausedForHuman: false,
        outcome: "REATTEMPT",
        language: decision.detected_language,
      };
    }

    // Stage PREPAID proposal (explicit confirmation mandatory before calling TMS)
    if (decision.suggested_outcome === "prepaid" && decision.information_complete) {
      const proposal: ProposedAction = { type: "PREPAID_LINK", mode: "prepaid" };
      await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: { proposedActionJson: proposal as Prisma.InputJsonValue },
      });
      await this.transitionAndPersist(
        conversation.id,
        conversation.state,
        "AWAITING_CONFIRMATION",
        decision.response_text,
        decision.detected_language,
        "PREPAID",
      );
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "AWAITING_CONFIRMATION",
        replyText: decision.response_text,
        pausedForHuman: false,
        outcome: "PREPAID",
        language: decision.detected_language,
      };
    }

    // Stage RTO proposal (clarify once on 'never ordered' before marking awaiting confirmation)
    if (decision.suggested_outcome === "rto" && decision.information_complete) {
      const proposal: ProposedAction = { type: "RTO", reason: "Customer confirmed refusal" };
      await this.prisma.conversation.update({
        where: { id: conversation.id },
        data: { proposedActionJson: proposal as Prisma.InputJsonValue },
      });
      await this.transitionAndPersist(
        conversation.id,
        conversation.state,
        "AWAITING_CONFIRMATION",
        decision.response_text,
        decision.detected_language,
        "RTO",
      );
      return {
        conversationId: conversation.id,
        duplicate: false,
        state: "AWAITING_CONFIRMATION",
        replyText: decision.response_text,
        pausedForHuman: false,
        outcome: "RTO",
        language: decision.detected_language,
      };
    }

    // Default safe continuation
    await this.transitionAndPersist(
      conversation.id,
      conversation.state,
      "WAITING_CUSTOMER",
      decision.response_text,
      decision.detected_language,
      GOLD_TO_PRISMA_OUTCOME[decision.suggested_outcome],
    );
    return {
      conversationId: conversation.id,
      duplicate: false,
      state: "WAITING_CUSTOMER",
      replyText: decision.response_text,
      pausedForHuman: false,
      outcome: GOLD_TO_PRISMA_OUTCOME[decision.suggested_outcome],
      language: decision.detected_language,
    };
  }

  /**
   * Secure address submission endpoint (never passes address/pincode to Sarvam 105B).
   * Encrypts values locally, validates pincode against TMS, then stages confirmation.
   */
  async submitSecureAddressForm(input: {
    conversationId: string;
    line1: string;
    landmark: string;
    city: string;
    pincode: string;
    correlationId?: string;
  }) {
    const env = getEnv();
    const conv = await this.prisma.conversation.findUnique({
      where: { id: input.conversationId },
      include: { ndrEvent: { include: { shipment: true } } },
    });
    if (!conv) throw new NotFoundError("Conversation not found");
    if (conv.controlMode === "HUMAN") throw new ConflictError("Conversation is under human takeover");

    const check = await this.tmsClient.checkPincode(input.pincode, {
      correlationId: input.correlationId,
    });
    if (!check.valid || !check.serviceable) {
      return {
        accepted: false,
        reason: "PINCODE_NOT_SERVICEABLE",
        message: "This pincode is invalid or currently not serviceable. Please enter another valid 6-digit pincode.",
      };
    }

    const encryptedAddress = encryptPii(
      JSON.stringify({
        line1: input.line1,
        landmark: input.landmark,
        city: input.city,
        pincode: input.pincode,
      }),
      env.APP_ENCRYPTION_KEY,
    ).toString("base64");

    const proposal: ProposedAction = {
      type: "ADDRESS_UPDATE",
      pincodeVerified: true,
      addressRefReady: true,
    };

    assertValidStateTransition(conv.state, "AWAITING_CONFIRMATION");
    await this.prisma.$transaction(async (tx) => {
      await tx.conversation.update({
        where: { id: conv.id },
        data: {
          state: "AWAITING_CONFIRMATION",
          collectedSlotsJson: {
            addressFormComplete: true,
            pincodeVerified: true,
            secureAddressEncB64: encryptedAddress,
          } as Prisma.InputJsonValue,
          proposedActionJson: proposal as Prisma.InputJsonValue,
        },
      });
      await recordTimelineEvent(tx, {
        shipmentId: conv.ndrEvent.shipmentId,
        ndrEventId: conv.ndrEventId,
        dedupeKey: `secure-addr-verified:${conv.id}:${input.pincode}`,
        eventType: "PINCODE_VERIFIED",
        actorType: "TMS",
        summary: `Secure address form validated for pincode ${input.pincode}`,
        payload: { conversationId: conv.id, pincode: input.pincode, serviceable: true },
      });
    });

    return {
      accepted: true,
      state: "AWAITING_CONFIRMATION" as ConversationState,
      pincodeVerified: true,
    };
  }

  /**
   * Executes a staged proposal ONLY after explicit customer confirmation.
   * Local conversation state reflects the actual persisted TMS outcome.
   */
  async confirmAndExecuteProposal(input: {
    conversationId: string;
    language?: SupportedLanguage;
    correlationId?: string;
    now?: Date;
  }): Promise<HandleTurnResult> {
    const env = getEnv();
    const conv = await this.prisma.conversation.findUnique({
      where: { id: input.conversationId },
      include: { ndrEvent: { include: { shipment: { include: { brandConfig: true } } } } },
    });
    if (!conv) throw new NotFoundError("Conversation not found");
    if (conv.state !== "AWAITING_CONFIRMATION" || !conv.proposedActionJson) {
      throw new ConflictError("No pending delivery proposal awaiting confirmation");
    }

    const proposal = conv.proposedActionJson as unknown as ProposedAction;
    const collected = (conv.collectedSlotsJson ?? {}) as Record<string, unknown>;
    const lang = input.language ?? (conv.detectedLanguage as SupportedLanguage) ?? "english";

    let addressOverride: { line1: string; landmark: string; city: string; pincode: string } | undefined;
    if (proposal.type === "ADDRESS_UPDATE") {
      if (typeof collected.secureAddressEncB64 !== "string") {
        throw new BadRequestError("Secure address form details are missing");
      }
      addressOverride = JSON.parse(
        decryptPii(Buffer.from(collected.secureAddressEncB64, "base64"), env.APP_ENCRYPTION_KEY),
      ) as { line1: string; landmark: string; city: string; pincode: string };
    }

    await this.prisma.conversation.update({
      where: { id: conv.id },
      data: { state: "PROCESSING_TMS" },
    });
    await recordTimelineEvent(this.prisma, {
      shipmentId: conv.ndrEvent.shipmentId,
      ndrEventId: conv.ndrEventId,
      dedupeKey: `customer-confirmed:${conv.id}:${proposal.type}`,
      eventType: "CUSTOMER_CONFIRMED",
      actorType: "CUSTOMER",
      summary: `Customer explicitly confirmed ${proposal.type}`,
      payload: { conversationId: conv.id, actionType: proposal.type },
    });

    const outcomeAction: OutcomeAction =
      proposal.type === "REATTEMPT"
        ? "REATTEMPT"
        : proposal.type === "ADDRESS_UPDATE"
          ? "ADDRESS_UPDATE"
          : proposal.type === "PREPAID_LINK"
            ? "PREPAID"
            : "RTO";

    const execution = await this.outcomeExecutor.executeConfirmedProposal({
      conversation: conv,
      ndrEvent: conv.ndrEvent,
      shipment: conv.ndrEvent.shipment,
      brandConfig: conv.ndrEvent.shipment.brandConfig,
      proposal,
      addressOverride,
      correlationId: input.correlationId,
      now: input.now,
    });

    const trackingCode = deriveTrackingCode(conv.id, env.CUSTOMER_TOKEN_SECRET);
    let nextState: ConversationState;
    let replyText: string;

    if (execution.status === "SUCCEEDED") {
      nextState = "RESOLVED";
      replyText =
        (proposal.type === "PREPAID_LINK"
          ? execution.paymentLink
            ? `Your payment mode is now prepaid pending. Please complete payment here: ${execution.paymentLink}`
            : "Your payment mode has been updated to prepaid pending. Please note payment is not yet complete."
          : `Confirmed! Your ${proposal.type.toLowerCase().replace("_", " ")} request has been recorded with status ${execution.remoteStatus ?? "UPDATED"}.`) +
        formatTokenNote(lang, trackingCode);
    } else if (execution.status === "UNKNOWN") {
      nextState = "RECONCILING";
      replyText =
        "We received your confirmation and are verifying the update with our delivery system. We will update you shortly — please do not worry." +
        formatTokenNote(lang, trackingCode);
    } else {
      nextState = "NEEDS_HUMAN";
      replyText = getTmsFailureSupportFallback(lang) + formatTokenNote(lang, trackingCode);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.conversation.update({
        where: { id: conv.id },
        data: {
          state: nextState,
          closedAt: nextState === "RESOLVED" ? new Date() : null,
        },
      });
      await this.upsertOutcome(
        tx,
        conv.id,
        outcomeAction,
        `TMS execution status: ${execution.status}`,
        { writeIntentId: execution.writeIntentId ?? null, remoteStatus: execution.remoteStatus ?? null },
        true,
        execution.status === "SUCCEEDED",
      );
      if (nextState === "RESOLVED") {
        await tx.ndrEvent.update({
          where: { id: conv.ndrEventId },
          data: { state: "RESOLVED", resolutionOutcome: outcomeAction, resolvedAt: new Date() },
        });
      } else if (nextState === "NEEDS_HUMAN") {
        await tx.ndrEvent.update({
          where: { id: conv.ndrEventId },
          data: { state: "NEEDS_HUMAN" },
        });
      }
      await this.persistOutbound(tx, conv.id, replyText, lang, outcomeAction);
    });

    await cancelPendingReminders(this.prisma, conv.id, `Conversation transitioned to ${nextState}`);

    sseHub.publish("ops", "conversation.updated", {
      conversationId: conv.id,
      state: nextState,
      outcome: outcomeAction,
      tmsStatus: execution.status,
    });
    if (nextState === "NEEDS_HUMAN") {
      sseHub.publish("ops", "takeover.needed", {
        conversationId: conv.id,
        reason: `TMS_${execution.status}`,
      });
    }

    return {
      conversationId: conv.id,
      duplicate: false,
      state: nextState,
      replyText,
      pausedForHuman: false,
      outcome: outcomeAction,
      language: lang,
    };
  }

  private async transitionAndPersist(
    conversationId: string,
    fromState: ConversationState,
    toState: ConversationState,
    replyText: string,
    language: SupportedLanguage,
    intentTag: string,
  ): Promise<void> {
    assertValidStateTransition(fromState, toState);
    await this.prisma.$transaction(async (tx) => {
      await tx.conversation.update({
        where: { id: conversationId },
        data: { state: toState },
      });
      await this.persistOutbound(tx, conversationId, replyText, language, intentTag);
    });
    sseHub.publish("ops", "conversation.updated", { conversationId, state: toState });
  }

  private async finalizeNoWriteOutcome(
    conversationId: string,
    fromState: ConversationState,
    toState: ConversationState,
    outcome: OutcomeAction,
    replyText: string,
    language: SupportedLanguage,
    reasonSummary: string,
  ): Promise<string> {
    assertValidStateTransition(fromState, toState);
    const trackingCode = deriveTrackingCode(conversationId, getEnv().CUSTOMER_TOKEN_SECRET);
    const finalReply =
      toState === "NEEDS_HUMAN" || toState === "CLOSED"
        ? replyText + formatTokenNote(language, trackingCode)
        : replyText;
    await this.prisma.$transaction(async (tx) => {
      const conv = await tx.conversation.update({
        where: { id: conversationId },
        data: {
          state: toState,
          closedAt: toState === "CLOSED" ? new Date() : null,
        },
      });
      await tx.ndrEvent.update({
        where: { id: conv.ndrEventId },
        data:
          toState === "NEEDS_HUMAN"
            ? { state: "NEEDS_HUMAN" }
            : { state: "RESOLVED", resolutionOutcome: outcome, resolvedAt: new Date() },
      });
      await this.upsertOutcome(tx, conversationId, outcome, reasonSummary, {}, false, false);
      await this.persistOutbound(tx, conversationId, finalReply, language, outcome);
    });
    await cancelPendingReminders(this.prisma, conversationId, reasonSummary);
    sseHub.publish("ops", "conversation.updated", { conversationId, state: toState, outcome });
    if (toState === "NEEDS_HUMAN") {
      sseHub.publish("ops", "takeover.needed", {
        conversationId,
        reason: reasonSummary,
      });
    }
    return finalReply;
  }

  private async persistOutbound(
    tx: Prisma.TransactionClient,
    conversationId: string,
    replyText: string,
    language: SupportedLanguage,
    intentTag: string,
  ): Promise<void> {
    const env = getEnv();
    await tx.message.create({
      data: {
        conversationId,
        direction: "OUTBOUND",
        senderType: "AI_AGENT",
        channel: "CHAT",
        bodyRedacted: replyText,
        bodyEnc: encryptPii(replyText, env.APP_ENCRYPTION_KEY),
        language,
        metadataJson: { intentTag },
      },
    });
  }

  private async upsertOutcome(
    tx: Prisma.TransactionClient,
    conversationId: string,
    action: OutcomeAction,
    reasonSummary: string,
    structuredPayloadJson: Record<string, unknown>,
    confirmedByCustomer: boolean,
    tmsSynced = false,
  ): Promise<void> {
    await tx.conversationOutcome.upsert({
      where: { conversationId },
      update: {
        action,
        reasonSummary,
        structuredPayloadJson: structuredPayloadJson as Prisma.InputJsonValue,
        confirmedByCustomer,
        confirmedAt: confirmedByCustomer ? new Date() : null,
        tmsSynced,
      },
      create: {
        conversationId,
        action,
        reasonSummary,
        structuredPayloadJson: structuredPayloadJson as Prisma.InputJsonValue,
        confirmedByCustomer,
        confirmedAt: confirmedByCustomer ? new Date() : null,
        tmsSynced,
      },
    });
  }
}
