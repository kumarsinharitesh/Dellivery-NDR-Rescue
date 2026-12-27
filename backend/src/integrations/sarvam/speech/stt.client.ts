import WebSocket from "ws";
import { logger } from "../../../utils/logger.js";

export interface TranscriptEvent {
  type: "partial" | "final";
  text: string;
  languageCode: string | null;
}

export interface SarvamSttConfig {
  apiKey: string;
  model?: string;
  wsBaseUrl?: string;
  sampleRate?: 8000 | 16000;
  languageCode?: string;
  mode?: "transcribe" | "codemix";
  maxReconnectAttempts?: number;
  connectTimeoutMs?: number;
}

const REQUIRED_STT_MODEL = "saaras:v4";

export class SarvamRealtimeSttClient {
  private ws: WebSocket | null = null;
  private closedByCaller = false;
  private fatalErrorReceived = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stableTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly model: string;
  private readonly wsUrl: string;
  private readonly apiKey: string;
  private readonly sampleRate: 8000 | 16000;
  private readonly maxReconnectAttempts: number;
  private readonly connectTimeoutMs: number;
  private onTranscript: ((ev: TranscriptEvent) => void) | null = null;
  private onErrorCb: ((err: Error) => void) | null = null;

  constructor(config: SarvamSttConfig) {
    const model = config.model ?? REQUIRED_STT_MODEL;
    if (model !== REQUIRED_STT_MODEL) {
      throw new Error(`SARVAM_STT_MODEL must be '${REQUIRED_STT_MODEL}'; received '${model}'`);
    }
    this.apiKey = config.apiKey;
    this.model = model;
    this.sampleRate = config.sampleRate ?? 8000;
    this.maxReconnectAttempts = config.maxReconnectAttempts ?? 2;
    this.connectTimeoutMs = config.connectTimeoutMs ?? 8_000;

    const base = (config.wsBaseUrl ?? "wss://api.sarvam.ai/speech-to-text-realtime/ws").replace(
      /\/+$/,
      "",
    );
    const params = new URLSearchParams({
      model: this.model,
      language_code: config.languageCode ?? "auto",
      sample_rate: String(this.sampleRate),
      encoding: "linear16",
      mode: config.mode ?? "codemix",
    });
    this.wsUrl = `${base}?${params.toString()}`;
  }

  setHandlers(handlers: {
    onTranscript: (ev: TranscriptEvent) => void;
    onError?: (err: Error) => void;
  }): void {
    this.onTranscript = handlers.onTranscript;
    this.onErrorCb = handlers.onError ?? null;
  }

  async connect(): Promise<void> {
    if (!this.apiKey) {
      throw new Error("SARVAM_API_KEY is required for Saaras v4 realtime STT");
    }
    this.closedByCaller = false;

    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl, {
        headers: { "api-subscription-key": this.apiKey },
      });
      this.ws = ws;

      const timer = setTimeout(() => {
        ws.terminate();
        reject(new Error("Sarvam Realtime STT connection timed out"));
      }, this.connectTimeoutMs);

      ws.once("open", () => {
        clearTimeout(timer);
        this.fatalErrorReceived = false;
        // Only reset retry counter after connection stays healthy for 5 seconds
        if (this.stableTimer) clearTimeout(this.stableTimer);
        this.stableTimer = setTimeout(() => {
          this.reconnectAttempts = 0;
        }, 5_000);
        resolve();
      });

      ws.on("message", (raw) => this.handleMessage(raw.toString("utf8")));

      ws.once("error", (err) => {
        clearTimeout(timer);
        this.onErrorCb?.(err);
        reject(err);
      });

      ws.on("close", (code, reasonBuf) => {
        clearTimeout(timer);
        if (this.stableTimer) {
          clearTimeout(this.stableTimer);
          this.stableTimer = null;
        }
        const reason = reasonBuf.toString("utf8");
        const isFatalClose =
          this.fatalErrorReceived || code === 4000 || code === 4001 || code === 4003 || code === 4004;
        if (isFatalClose) {
          logger.error("Sarvam STT closed with fatal error; stopping reconnects", {
            code,
            reason: reason.slice(0, 160),
          });
          this.onErrorCb?.(new Error(`Sarvam STT closed (${code}): ${reason}`));
          return;
        }
        if (!this.closedByCaller && this.reconnectAttempts < this.maxReconnectAttempts) {
          this.reconnectAttempts += 1;
          const delayMs = 500 * Math.pow(2, this.reconnectAttempts - 1);
          logger.warn("Sarvam STT socket closed; attempting bounded reconnect", {
            code,
            attempt: this.reconnectAttempts,
            delayMs,
          });
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.closedByCaller) void this.connect().catch(() => {});
          }, delayMs);
        }
      });
    });
  }

  sendPcmAudioBase64(base64Pcm: string): boolean {
    if (!base64Pcm || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(
      JSON.stringify({
        event: "audio_input",
        audio: base64Pcm,
      }),
    );
    return true;
  }

  /**
   * Parses Sarvam STT events, clearly separating `partial` vs `final` transcripts.
   * Never fabricates a transcript on silence or malformed frames.
   */
  public handleMessage(raw: string): TranscriptEvent | null {
    try {
      const msg = JSON.parse(raw) as Record<string, unknown>;
      const eventName = String(msg.event ?? "").toLowerCase();
      if (eventName === "error") {
        if (msg.is_fatal === true) {
          this.fatalErrorReceived = true;
        }
        const errMsg = typeof msg.message === "string" ? msg.message : "Sarvam STT error";
        logger.warn("Sarvam STT error event received", {
          code: typeof msg.code === "string" ? msg.code : "unknown",
          isFatal: msg.is_fatal === true,
          message: errMsg.slice(0, 160),
        });
        this.onErrorCb?.(new Error(errMsg));
        return null;
      }

      if (
        eventName === "session.begin" ||
        eventName === "vad.speech_start" ||
        eventName === "vad.speech_end"
      ) {
        return null;
      }

      const data = (msg.data && typeof msg.data === "object" ? msg.data : msg) as Record<
        string,
        unknown
      >;
      // Real Sarvam saaras:v4 WS sends `text` + `language`; keep `transcript` + `language_code` fallbacks
      const rawText =
        typeof data.text === "string"
          ? data.text
          : typeof msg.text === "string"
            ? msg.text
            : typeof data.transcript === "string"
              ? data.transcript
              : typeof msg.transcript === "string"
                ? msg.transcript
                : "";
      const text = rawText.trim();
      if (!text) return null;

      const msgType = String(msg.type ?? data.type ?? eventName).toLowerCase();
      const isFinal =
        msgType === "final" ||
        msgType === "transcript" ||
        msgType.includes("final") ||
        msgType.includes("completed") ||
        msgType.includes("transcribed") ||
        data.is_final === true;
      const languageCode =
        typeof data.language === "string"
          ? data.language
          : typeof msg.language === "string"
            ? msg.language
            : typeof data.language_code === "string"
              ? data.language_code
              : typeof msg.language_code === "string"
                ? msg.language_code
                : null;
      const ev: TranscriptEvent = {
        type: isFinal ? "final" : "partial",
        text,
        languageCode,
      };
      this.onTranscript?.(ev);
      return ev;
    } catch {
      this.onErrorCb?.(new Error("Malformed Sarvam STT WebSocket payload"));
      return null;
    }
  }

  close(): void {
    this.closedByCaller = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.stableTimer) {
      clearTimeout(this.stableTimer);
      this.stableTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        this.ws.terminate();
      }
      this.ws = null;
    }
  }
}

export interface SarvamRestSttOptions {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  audioBuffer: Buffer;
  mimeType?: string;
  filename?: string;
  languageCode?: string;
  mode?: "transcribe" | "codemix";
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface SarvamRestSttResult {
  transcript: string;
  languageCode: string | null;
}

/**
 * Serverless-compatible HTTP REST speech-to-text using Sarvam `saaras:v4`
 * (`POST https://api.sarvam.ai/speech-to-text`).
 * Reuses the exact same model requirement as realtime streaming WebSocket STT.
 * Never fabricates transcripts on silence or error.
 */
export async function transcribeAudioBuffer(
  options: SarvamRestSttOptions,
): Promise<SarvamRestSttResult> {
  const model = options.model ?? REQUIRED_STT_MODEL;
  if (model !== REQUIRED_STT_MODEL) {
    throw new Error(`SARVAM_STT_MODEL must be '${REQUIRED_STT_MODEL}'; received '${model}'`);
  }
  if (!options.apiKey) {
    throw new Error("SARVAM_API_KEY is required for Saaras v4 REST STT");
  }
  if (options.audioBuffer.length === 0) {
    return { transcript: "", languageCode: null };
  }

  const base = (options.baseUrl ?? "https://api.sarvam.ai").replace(/\/+$/, "");
  const mimeType = options.mimeType || "audio/webm";
  const ext = mimeType.includes("wav")
    ? "wav"
    : mimeType.includes("ogg")
      ? "ogg"
      : mimeType.includes("mp4") || mimeType.includes("m4a")
        ? "m4a"
        : mimeType.includes("mpeg") || mimeType.includes("mp3")
          ? "mp3"
          : "webm";
  const filename = options.filename || `utterance.${ext}`;

  const form = new FormData();
  const blob = new Blob([new Uint8Array(options.audioBuffer)], { type: mimeType });
  form.append("file", blob, filename);
  form.append("model", model);
  form.append("mode", options.mode ?? "codemix");
  if (options.languageCode && options.languageCode !== "auto") {
    form.append("language_code", options.languageCode);
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 20_000);

  try {
    const res = await fetchImpl(`${base}/speech-to-text`, {
      method: "POST",
      headers: { "api-subscription-key": options.apiKey },
      body: form,
      signal: controller.signal,
    });

    if (!res.ok) {
      logger.warn("Sarvam Saaras v4 REST STT failed", {
        statusCode: res.status,
        model,
      });
      throw new Error(`Sarvam STT request failed with status ${res.status}`);
    }

    const payload = (await res.json()) as Record<string, unknown>;
    const transcript = typeof payload.transcript === "string" ? payload.transcript.trim() : "";
    const languageCode =
      typeof payload.language_code === "string" ? payload.language_code : null;
    return { transcript, languageCode };
  } finally {
    clearTimeout(timer);
  }
}
