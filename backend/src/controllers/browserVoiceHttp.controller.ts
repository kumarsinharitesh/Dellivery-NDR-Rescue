import type { Request, Response } from "express";
import { z } from "zod";
import { createConversationOrchestrator } from "../agents/index.js";
import { getEnv } from "../config/env.js";
import { getPrisma } from "../config/prisma.js";
import { transcribeAudioBuffer } from "../integrations/sarvam/speech/stt.client.js";
import { SarvamTtsClient, pcmToWavBuffer } from "../integrations/sarvam/speech/tts.client.js";
import { resolveBrowserTtsTarget } from "../integrations/voice/browserVoice.gateway.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { AppError, NotFoundError, UnauthorizedError } from "../utils/errors.js";
import { logger } from "../utils/logger.js";
import { deriveTrackingCode } from "../utils/trackingCode.js";

// Keep decoded payload safely below Vercel's 4.5 MB serverless request limit (~2.6 MB binary)
export const MAX_VOICE_AUDIO_BASE64_CHARS = 3_500_000;

export const voiceTurnBodySchema = z.object({
  audioBase64: z.string().min(16, "Audio data is required").max(MAX_VOICE_AUDIO_BASE64_CHARS),
  mimeType: z
    .string()
    .trim()
    .regex(/^audio\/[a-zA-Z0-9.+-]+(;\s*codecs=[a-zA-Z0-9.,_-]+)?$/, "Unsupported audio MIME type")
    .optional()
    .default("audio/webm"),
  filename: z.string().trim().min(1).max(80).optional(),
  languageHint: z.string().trim().min(2).max(16).optional(),
});

export interface BrowserVoiceHttpDeps {
  transcribeFn?: typeof transcribeAudioBuffer;
  createTtsClient?: (sampleRate: 8000 | 16000) => SarvamTtsClient;
  orchestratorFactory?: typeof createConversationOrchestrator;
}

/**
 * Serverless-compatible HTTP voice turn endpoint (`POST /api/v1/conversations/session/voice-turn`).
 *
 * Uses the exact same production stack as the WebSocket gateway:
 * - STT: Sarvam `saaras:v4` REST (`POST /speech-to-text`)
 * - Reasoning: `ConversationOrchestrator` (`sarvam-105b`, PII redaction, STOP, confirmations, TMS validation)
 * - TTS: Sarvam `bulbul:v4-flash` (honestly returns `TAMIL_SPEAKER_NOT_CONFIGURED` if Tamil speaker unset)
 * - Tracking: additive `BrowserVoiceSession` row ONLY (never creates `VoiceCall` phone records
 *   and never consumes outbound reminders or touches the TRAI 1601 compliance gate).
 * - Privacy: ephemeral in-memory audio buffer only; raw audio is never saved to disk or DB.
 */
export function createBrowserVoiceTurnHandler(deps: BrowserVoiceHttpDeps = {}) {
  return asyncHandler(async (req: Request, res: Response) => {
    const conversationId = req.customerActor?.conversationId;
    if (!conversationId) {
      throw new UnauthorizedError("Customer conversation context missing");
    }

    const body = voiceTurnBodySchema.parse(req.body);
    const env = getEnv();
    const prisma = getPrisma();

    if (!env.SARVAM_API_KEY && !deps.transcribeFn) {
      throw new AppError(
        503,
        "STT_UNAVAILABLE",
        "Sarvam speech recognition is not configured on this deployment.",
      );
    }

    const conv = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        ndrEvent: { include: { shipment: { include: { brandConfig: true } } } },
      },
    });
    if (!conv) {
      throw new NotFoundError("Conversation not found");
    }

    const cleanBase64 = body.audioBase64.includes(",")
      ? (body.audioBase64.split(",")[1] ?? "")
      : body.audioBase64;
    const audioBuffer = Buffer.from(cleanBase64, "base64");
    if (audioBuffer.length < 32) {
      throw new AppError(400, "INVALID_AUDIO", "Recorded audio clip is empty or too short.");
    }

    const normalizedMime = body.mimeType.split(";")[0]?.trim() || "audio/webm";
    const session = await prisma.browserVoiceSession.create({
      data: {
        conversationId: conv.id,
        channel: "BROWSER_VOICE",
        status: "ACTIVE",
        languageCode: conv.detectedLanguage ?? "english",
      },
    });

    try {
      const transcribe = deps.transcribeFn ?? transcribeAudioBuffer;
      const stt = await transcribe({
        apiKey: env.SARVAM_API_KEY,
        baseUrl: env.SARVAM_BASE_URL,
        model: env.SARVAM_STT_MODEL,
        audioBuffer,
        mimeType: normalizedMime,
        filename: body.filename,
        languageCode: "auto",
        mode: "codemix",
      });

      if (!stt.transcript) {
        await prisma.browserVoiceSession.update({
          where: { id: session.id },
          data: {
            status: "COMPLETED",
            utteranceCount: 0,
            endedAt: new Date(),
          },
        });
        res.status(200).json({
          sessionId: session.id,
          noSpeech: true,
          transcript: "",
          language: conv.detectedLanguage ?? "english",
          languageCode: stt.languageCode,
        });
        return;
      }

      const orchestrator = (deps.orchestratorFactory ?? createConversationOrchestrator)();
      const result = await orchestrator.handleCustomerMessage({
        conversationId: conv.id,
        messageText: stt.transcript,
        externalMsgId: `bvoice-http-${session.id}`,
        correlationId: req.correlationId,
      });

      const ttsSampleRate: 8000 | 16000 = env.VOICE_TTS_SAMPLE_RATE === 16000 ? 16000 : 8000;
      let ttsAudioBase64: string | null = null;
      let ttsUnavailableReason: string | null = null;
      let ttsChars = 0;

      if (result.replyText && !result.pausedForHuman) {
        const ttsTarget = resolveBrowserTtsTarget(
          result.language,
          env,
          conv.ndrEvent.shipment.brandConfig,
        );
        if (!ttsTarget.speaker) {
          ttsUnavailableReason = ttsTarget.reasonIfUnavailable ?? "SPEAKER_NOT_CONFIGURED";
        } else if (!env.SARVAM_API_KEY && !deps.createTtsClient) {
          ttsUnavailableReason = "SARVAM_API_KEY_MISSING";
        } else {
          const ttsClient = deps.createTtsClient
            ? deps.createTtsClient(ttsSampleRate)
            : new SarvamTtsClient({
                apiKey: env.SARVAM_API_KEY,
                baseUrl: env.SARVAM_BASE_URL,
                model: env.SARVAM_TTS_MODEL,
                sampleRate: ttsSampleRate,
              });
          try {
            const synthesized = await ttsClient.synthesize({
              text: result.replyText,
              languageCode: ttsTarget.languageCode,
              speaker: ttsTarget.speaker,
            });
            ttsChars = synthesized.characters;
            ttsAudioBase64 = pcmToWavBuffer(synthesized.pcmBuffer, synthesized.sampleRate).toString(
              "base64",
            );
          } catch (ttsErr) {
            logger.warn("HTTP browser voice TTS failed; preserving text reply", {
              sessionId: session.id,
              error: ttsErr instanceof Error ? ttsErr.message : String(ttsErr),
            });
            ttsUnavailableReason = "TTS_SYNTHESIS_FAILED";
          }
        }
      }

      await prisma.browserVoiceSession.update({
        where: { id: session.id },
        data: {
          status: "COMPLETED",
          languageCode: result.language ?? conv.detectedLanguage ?? "english",
          utteranceCount: 1,
          ttsCharacters: ttsChars,
          endedAt: new Date(),
        },
      });

      res.status(200).json({
        sessionId: session.id,
        noSpeech: false,
        transcript: stt.transcript,
        languageCode: stt.languageCode,
        replyText: result.replyText,
        state: result.state,
        outcome: result.outcome,
        language: result.language,
        pausedForHuman: result.pausedForHuman,
        trackingCode: deriveTrackingCode(conv.id, env.CUSTOMER_TOKEN_SECRET),
        ttsAudioBase64,
        ttsFormat: ttsAudioBase64 ? "audio/wav" : null,
        ttsSampleRate: ttsAudioBase64 ? ttsSampleRate : null,
        ttsUnavailableReason,
      });
    } catch (err) {
      await prisma.browserVoiceSession
        .update({
          where: { id: session.id },
          data: {
            status: "FAILED",
            failureReason: (err instanceof Error ? err.message : String(err)).slice(0, 200),
            endedAt: new Date(),
          },
        })
        .catch(() => undefined);
      throw err;
    }
  });
}

export const postBrowserVoiceTurnHandler = createBrowserVoiceTurnHandler();
