import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import jwt from "jsonwebtoken";
import { WebSocket, WebSocketServer } from "ws";
import { createConversationOrchestrator } from "../../agents/index.js";
import { getEnv, type EnvConfig } from "../../config/env.js";
import { getPrisma } from "../../config/prisma.js";
import type { CustomerActor } from "../../middleware/auth.js";
import { logger } from "../../utils/logger.js";
import { deriveTrackingCode } from "../../utils/trackingCode.js";
import { SarvamRealtimeSttClient } from "../sarvam/speech/stt.client.js";
import {
  SarvamTtsClient,
  pcmToWavBuffer,
  type SarvamTtsLanguageCode,
} from "../sarvam/speech/tts.client.js";

export const BROWSER_VOICE_WS_PATH = "/api/v1/voice/browser-stream";

export interface BrowserVoiceTtsTarget {
  languageCode: SarvamTtsLanguageCode;
  speaker: string | null;
  reasonIfUnavailable?: string;
}

/**
 * Resolves Bulbul v4 Flash language code and configured speaker ID honestly.
 * NEVER fabricates or substitutes an undocumented speaker for Tamil.
 */
export function resolveBrowserTtsTarget(
  language: string | null | undefined,
  env: Pick<EnvConfig, "VOICE_SPEAKER_ENGLISH" | "VOICE_SPEAKER_HINDI" | "VOICE_SPEAKER_TAMIL">,
  brand?: {
    voiceSpeakerEnglish?: string | null;
    voiceSpeakerHindi?: string | null;
    voiceSpeakerTamil?: string | null;
  } | null,
): BrowserVoiceTtsTarget {
  const norm = (language ?? "english").toLowerCase();
  if (norm === "tamil" || norm === "ta") {
    const speaker = brand?.voiceSpeakerTamil || env.VOICE_SPEAKER_TAMIL || "";
    return speaker
      ? { languageCode: "ta-IN", speaker }
      : {
          languageCode: "ta-IN",
          speaker: null,
          reasonIfUnavailable: "TAMIL_SPEAKER_NOT_CONFIGURED",
        };
  }
  if (norm === "hindi" || norm === "hi" || norm === "hinglish") {
    const speaker = brand?.voiceSpeakerHindi || env.VOICE_SPEAKER_HINDI || "";
    return speaker
      ? { languageCode: "hi-IN", speaker }
      : {
          languageCode: "hi-IN",
          speaker: null,
          reasonIfUnavailable: "HINDI_SPEAKER_NOT_CONFIGURED",
        };
  }
  const speaker = brand?.voiceSpeakerEnglish || env.VOICE_SPEAKER_ENGLISH || "";
  return speaker
    ? { languageCode: "en-IN", speaker }
    : {
        languageCode: "en-IN",
        speaker: null,
        reasonIfUnavailable: "ENGLISH_SPEAKER_NOT_CONFIGURED",
      };
}

export interface BrowserVoiceClientMessage {
  type: "audio" | "text_utterance" | "cancel" | "interrupt" | "stop_session";
  data?: string;
  text?: string;
  sampleRate?: number;
}

export interface BrowserVoiceGatewayDeps {
  createSttClient?: (opts: { sampleRate: 8000 | 16000; languageCode: string }) => SarvamRealtimeSttClient;
  createTtsClient?: (sampleRate: 8000 | 16000) => SarvamTtsClient;
  orchestratorFactory?: typeof createConversationOrchestrator;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function rejectUpgrade(socket: Duplex, status: number, text: string): void {
  socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${text}`);
  socket.destroy();
}

/**
 * Attaches the authenticated, customer-initiated in-browser voice WebSocket gateway
 * on `/api/v1/voice/browser-stream`.
 *
 * Strict separation guarantees:
 * - Does NOT touch Exotel outbound calling or TRAI 1601 compliance gate.
 * - Does NOT create `VoiceCall` phone records or consume outbound reminders.
 * - Does NOT store raw audio recordings.
 * - Reuses `SarvamRealtimeSttClient` (saaras:v4), `ConversationOrchestrator` (sarvam-105b),
 *   and `SarvamTtsClient` (bulbul:v4-flash).
 */
export function attachBrowserVoiceGateway(
  server: HttpServer,
  deps: BrowserVoiceGatewayDeps = {},
): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });

  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const rawUrl = req.url ?? "";
    const parsedUrl = new URL(rawUrl, "http://127.0.0.1");
    if (parsedUrl.pathname !== BROWSER_VOICE_WS_PATH) {
      return;
    }

    const token = parsedUrl.searchParams.get("token") ?? "";
    if (!token) {
      rejectUpgrade(socket, 401, "Unauthorized");
      return;
    }

    let actor: CustomerActor;
    try {
      const payload = jwt.verify(token, getEnv().CUSTOMER_TOKEN_SECRET) as Partial<CustomerActor>;
      if (!payload.conversationId || payload.scope !== "customer_chat") {
        rejectUpgrade(socket, 401, "Unauthorized");
        return;
      }
      actor = { conversationId: payload.conversationId, scope: "customer_chat" };
    } catch {
      rejectUpgrade(socket, 401, "Unauthorized");
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      void handleBrowserVoiceConnection(ws, actor, deps);
    });
  });

  return wss;
}

async function handleBrowserVoiceConnection(
  ws: WebSocket,
  actor: CustomerActor,
  deps: BrowserVoiceGatewayDeps,
): Promise<void> {
  const env = getEnv();
  const prisma = getPrisma();
  const orchestrator = (deps.orchestratorFactory ?? createConversationOrchestrator)();
  const sttSampleRate: 8000 | 16000 = env.VOICE_STT_SAMPLE_RATE === 16000 ? 16000 : 8000;
  const ttsSampleRate: 8000 | 16000 = env.VOICE_TTS_SAMPLE_RATE === 16000 ? 16000 : 8000;

  let closed = false;
  let turnSeq = 0;
  let activeTurnSeq = 0;
  let processingUtterance = false;
  let sttClient: SarvamRealtimeSttClient | null = null;
  let sttReady = false;
  let sessionId: string | null = null;
  let utteranceCount = 0;
  let ttsCharsTotal = 0;

  const conv = await prisma.conversation.findUnique({
    where: { id: actor.conversationId },
    include: {
      ndrEvent: { include: { shipment: { include: { brandConfig: true } } } },
    },
  });

  if (!conv) {
    sendJson(ws, { type: "error", code: "CONVERSATION_NOT_FOUND", message: "Conversation not found." });
    ws.close();
    return;
  }

  // Create strictly separate BrowserVoiceSession metadata row (NEVER a VoiceCall phone row!)
  const session = await prisma.browserVoiceSession.create({
    data: {
      conversationId: conv.id,
      channel: "BROWSER_VOICE",
      status: "ACTIVE",
      languageCode: conv.detectedLanguage ?? "english",
    },
  });
  sessionId = session.id;

  const finalizeSession = async (status: "COMPLETED" | "FAILED" | "CANCELLED", reason?: string) => {
    if (!sessionId) return;
    const idToUpdate = sessionId;
    sessionId = null;
    await prisma.browserVoiceSession
      .update({
        where: { id: idToUpdate },
        data: {
          status,
          utteranceCount,
          ttsCharacters: ttsCharsTotal,
          failureReason: reason?.slice(0, 200) ?? null,
          endedAt: new Date(),
        },
      })
      .catch(() => undefined);
  };

  const cleanup = async (status: "COMPLETED" | "FAILED" | "CANCELLED", reason?: string) => {
    if (closed) return;
    closed = true;
    sttClient?.close();
    sttClient = null;
    await finalizeSession(status, reason);
  };

  const processFinalTranscript = async (rawText: string) => {
    const cleaned = rawText.trim();
    if (!cleaned || closed) return;
    if (processingUtterance) return;

    processingUtterance = true;
    turnSeq += 1;
    const mySeq = turnSeq;
    activeTurnSeq = mySeq;

    sendJson(ws, { type: "processing" });

    try {
      // Reuse the EXACT production ConversationOrchestrator (sarvam-105b, PII redaction,
      // STOP bypass, human takeover pause, mandatory confirmation, TMS write validation)
      const result = await orchestrator.handleCustomerMessage({
        conversationId: conv.id,
        messageText: cleaned,
        externalMsgId: `bvoice-${session.id}-${mySeq}`,
      });

      if (closed || activeTurnSeq !== mySeq) {
        return; // Utterance cancelled or interrupted before reply arrived
      }

      utteranceCount += 1;
      const trackingCode = deriveTrackingCode(conv.id, env.CUSTOMER_TOKEN_SECRET);

      sendJson(ws, {
        type: "assistant_reply",
        text: result.replyText,
        state: result.state,
        outcome: result.outcome,
        language: result.language,
        pausedForHuman: result.pausedForHuman,
        trackingCode,
      });

      // Synthesize speech via Bulbul v4 Flash ONLY if a real reply exists & speaker is configured
      if (!result.replyText || result.pausedForHuman) {
        return;
      }

      const ttsTarget = resolveBrowserTtsTarget(
        result.language,
        env,
        conv.ndrEvent.shipment.brandConfig,
      );
      if (!ttsTarget.speaker) {
        sendJson(ws, {
          type: "tts_unavailable",
          language: result.language ?? "unknown",
          reason: ttsTarget.reasonIfUnavailable ?? "SPEAKER_NOT_CONFIGURED",
        });
        return;
      }

      if (!env.SARVAM_API_KEY && !deps.createTtsClient) {
        sendJson(ws, {
          type: "tts_unavailable",
          language: result.language ?? "unknown",
          reason: "SARVAM_API_KEY_MISSING",
        });
        return;
      }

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

        if (closed || activeTurnSeq !== mySeq) {
          return; // Customer interrupted AI before audio finished generating
        }

        ttsCharsTotal += synthesized.characters;
        const wav = pcmToWavBuffer(synthesized.pcmBuffer, synthesized.sampleRate);
        sendJson(ws, {
          type: "tts_audio",
          format: "audio/wav",
          sampleRate: synthesized.sampleRate,
          data: wav.toString("base64"),
        });
      } catch (ttsErr) {
        logger.warn("Browser voice Bulbul v4 Flash TTS failed; text reply preserved", {
          sessionId: session.id,
          error: ttsErr instanceof Error ? ttsErr.message : String(ttsErr),
        });
        sendJson(ws, {
          type: "tts_unavailable",
          language: result.language ?? "unknown",
          reason: "TTS_SYNTHESIS_FAILED",
        });
      }
    } catch (err) {
      logger.warn("Browser voice utterance processing failed", {
        sessionId: session.id,
        error: err instanceof Error ? err.message : String(err),
      });
      sendJson(ws, {
        type: "error",
        code: "ORCHESTRATION_ERROR",
        message: "Could not process your spoken message. You can keep chatting by text.",
      });
    } finally {
      processingUtterance = false;
    }
  };

  // Connect Saaras v4 Realtime STT (raw audio is streamed directly, NEVER saved to disk or DB)
  if (env.SARVAM_API_KEY || deps.createSttClient) {
    try {
      sttClient = deps.createSttClient
        ? deps.createSttClient({ sampleRate: sttSampleRate, languageCode: "auto" })
        : new SarvamRealtimeSttClient({
            apiKey: env.SARVAM_API_KEY,
            model: env.SARVAM_STT_MODEL,
            sampleRate: sttSampleRate,
            languageCode: "auto",
            mode: "codemix",
          });
      sttClient.setHandlers({
        onTranscript: (ev) => {
          if (closed) return;
          // Emit partial vs final separately; NEVER run business actions on partials!
          sendJson(ws, {
            type: "transcript",
            kind: ev.type,
            text: ev.text,
            languageCode: ev.languageCode,
          });
          if (ev.type === "final") {
            void processFinalTranscript(ev.text);
          }
        },
        onError: () => {
          sendJson(ws, {
            type: "error",
            code: "STT_STREAM_ERROR",
            message: "Speech recognition encountered an issue. You can retry or switch to text.",
          });
        },
      });
      await sttClient.connect();
      sttReady = true;
    } catch (err) {
      logger.warn("Saaras v4 STT connect failed for browser voice session", {
        sessionId: session.id,
        error: err instanceof Error ? err.message : String(err),
      });
      sttClient?.close();
      sttClient = null;
      sttReady = false;
    }
  }

  sendJson(ws, {
    type: "ready",
    sessionId: session.id,
    sampleRate: sttSampleRate,
    sttModel: env.SARVAM_STT_MODEL,
    ttsModel: env.SARVAM_TTS_MODEL,
    sttConnected: sttReady,
    language: conv.detectedLanguage ?? "english",
  });

  if (!sttReady) {
    sendJson(ws, {
      type: "error",
      code: "STT_UNAVAILABLE",
      message: "Live Sarvam speech recognition is unavailable right now. Please try again or use text chat.",
    });
  }

  ws.on("message", (raw) => {
    try {
      const msg = JSON.parse(raw.toString("utf8")) as BrowserVoiceClientMessage;
      if (msg.type === "audio" && typeof msg.data === "string") {
        // Stream ephemeral PCM directly to Saaras v4; never persisted!
        sttClient?.sendPcmAudioBase64(msg.data);
      } else if (msg.type === "text_utterance" && typeof msg.text === "string") {
        sendJson(ws, { type: "transcript", kind: "final", text: msg.text, languageCode: null });
        void processFinalTranscript(msg.text);
      } else if (msg.type === "cancel" || msg.type === "interrupt") {
        activeTurnSeq = turnSeq + 1;
        processingUtterance = false;
      } else if (msg.type === "stop_session") {
        void cleanup("COMPLETED").then(() => {
          sendJson(ws, { type: "session_ended", status: "COMPLETED" });
          ws.close();
        });
      }
    } catch {
      sendJson(ws, { type: "error", code: "BAD_FRAME", message: "Invalid voice message frame." });
    }
  });

  ws.on("close", () => {
    void cleanup("COMPLETED");
  });

  ws.on("error", () => {
    void cleanup("FAILED", "WEBSOCKET_ERROR");
  });
}
