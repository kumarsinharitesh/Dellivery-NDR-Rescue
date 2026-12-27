import type WebSocket from "ws";
import { logger } from "../../../utils/logger.js";
import type { SarvamRealtimeSttClient } from "../../sarvam/speech/stt.client.js";

export interface ExotelStartEvent {
  event: "start";
  stream_sid: string;
  start?: {
    call_sid?: string;
    stream_sid?: string;
    media_format?: {
      sample_rate?: number | string;
      encoding?: string;
      channels?: number;
    };
  };
}

export interface BridgeCallbacks {
  onStart?: (meta: { streamSid: string; callSid: string; sampleRate: number }) => Promise<void> | void;
  onFinalTranscript?: (text: string, languageCode: string | null) => Promise<void> | void;
  onDtmf?: (digit: string) => void;
  onStop?: (reason: string) => Promise<void> | void;
}

const FRAME_BYTES_8KHZ_20MS = 320;

/**
 * Splits a raw 16-bit mono PCM buffer into Exotel-compatible 20ms chunks (320 bytes @ 8kHz).
 */
export function chunkPcmForExotel(pcm: Buffer, chunkBytes = FRAME_BYTES_8KHZ_20MS): Buffer[] {
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < pcm.length; offset += chunkBytes) {
    chunks.push(pcm.subarray(offset, Math.min(offset + chunkBytes, pcm.length)));
  }
  return chunks;
}

/**
 * Bidirectional Exotel AgentStream WebSocket bridge.
 * - Reads actual `start.media_format.sample_rate`
 * - Streams incoming audio to Sarvam Saaras v4 STT
 * - Sends chunked linear16 PCM media frames + `mark` completion events
 * - Supports barge-in: cancels pending playback & emits Exotel `clear` event
 * - Never logs raw audio frames
 */
export class ExotelStreamBridge {
  private streamSid: string | null = null;
  private callSid: string | null = null;
  private sampleRate = 8000;
  private playbackGeneration = 0;
  private isPlaying = false;
  private closed = false;
  private timeoutTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly ws: Pick<WebSocket, "send" | "close" | "on" | "readyState">,
    private readonly sttClient: Pick<SarvamRealtimeSttClient, "sendPcmAudioBase64" | "close"> | null,
    private readonly callbacks: BridgeCallbacks,
    private readonly maxDurationSec = 180,
  ) {
    this.timeoutTimer = setTimeout(() => {
      void this.closeSession("max_duration_reached");
    }, this.maxDurationSec * 1000);
    this.timeoutTimer.unref?.();
  }

  get sessionMeta() {
    return { streamSid: this.streamSid, callSid: this.callSid, sampleRate: this.sampleRate };
  }

  async handleIncomingJson(raw: string): Promise<void> {
    if (this.closed) return;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    const event = String(payload.event ?? "");
    if (event === "connected") {
      return;
    }

    if (event === "start") {
      const startObj = (payload.start ?? {}) as NonNullable<ExotelStartEvent["start"]>;
      this.streamSid = String(payload.stream_sid ?? startObj.stream_sid ?? "");
      this.callSid = String(startObj.call_sid ?? "");
      const srRaw = startObj.media_format?.sample_rate;
      const parsedSr = srRaw !== undefined ? Number(srRaw) : 8000;
      this.sampleRate = Number.isFinite(parsedSr) && parsedSr > 0 ? parsedSr : 8000;

      logger.info("Exotel AgentStream started", {
        streamSid: this.streamSid,
        callSid: this.callSid,
        sampleRate: this.sampleRate,
      });
      await this.callbacks.onStart?.({
        streamSid: this.streamSid,
        callSid: this.callSid,
        sampleRate: this.sampleRate,
      });
      return;
    }

    if (event === "media") {
      const media = (payload.media ?? {}) as { payload?: string };
      if (typeof media.payload === "string" && media.payload.length > 0) {
        this.sttClient?.sendPcmAudioBase64(media.payload);
      }
      return;
    }

    if (event === "dtmf") {
      const dtmf = (payload.dtmf ?? {}) as { digit?: string };
      if (typeof dtmf.digit === "string") {
        this.callbacks.onDtmf?.(dtmf.digit);
      }
      return;
    }

    if (event === "stop") {
      await this.closeSession("provider_stop");
    }
  }

  /**
   * Triggers barge-in interruption: stops pending queued playback and sends Exotel `clear`.
   */
  interruptPlayback(): void {
    this.playbackGeneration += 1;
    if (!this.isPlaying || !this.streamSid || this.closed) return;
    this.isPlaying = false;
    this.ws.send(
      JSON.stringify({
        event: "clear",
        stream_sid: this.streamSid,
      }),
    );
  }

  /**
   * Streams raw linear16 PCM audio frames back to Exotel, followed by a `mark` completion event.
   * Aborts immediately if a newer generation (`interruptPlayback`) occurs.
   */
  async sendPcmPlayback(pcmBuffer: Buffer, markName = "response_end"): Promise<boolean> {
    if (!this.streamSid || this.closed) return false;
    const myGen = ++this.playbackGeneration;
    this.isPlaying = true;
    const chunkBytes = Math.round((this.sampleRate * 2 * 20) / 1000); // 320B @ 8kHz, 640B @ 16kHz
    const chunks = chunkPcmForExotel(pcmBuffer, chunkBytes);

    for (const chunk of chunks) {
      if (this.closed || this.playbackGeneration !== myGen) {
        return false; // Interrupted by barge-in or session closed
      }
      this.ws.send(
        JSON.stringify({
          event: "media",
          stream_sid: this.streamSid,
          media: { payload: chunk.toString("base64") },
        }),
      );
    }

    this.ws.send(
      JSON.stringify({
        event: "mark",
        stream_sid: this.streamSid,
        mark: { name: markName },
      }),
    );
    this.isPlaying = false;
    return true;
  }

  async closeSession(reason: string): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.playbackGeneration += 1;
    if (this.timeoutTimer) {
      clearTimeout(this.timeoutTimer);
      this.timeoutTimer = null;
    }
    this.sttClient?.close();
    try {
      this.ws.close();
    } catch {
      // already closed
    }
    await this.callbacks.onStop?.(reason);
  }
}
