import { logger } from "../../../utils/logger.js";

export type SarvamTtsLanguageCode = "en-IN" | "hi-IN" | "ta-IN";

export interface SarvamTtsConfig {
  apiKey: string;
  baseUrl?: string;
  model?: string;
  sampleRate?: 8000 | 16000;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

export interface SynthesizeRequest {
  text: string;
  languageCode: SarvamTtsLanguageCode;
  speaker: string;
  pace?: number;
  pitch?: number;
  loudness?: number;
}

export interface SynthesizeResult {
  pcmBuffer: Buffer;
  sampleRate: 8000 | 16000;
  characters: number;
  model: string;
}

const REQUIRED_TTS_MODEL = "bulbul:v4-flash";
const ALLOWED_LANG_CODES = new Set<SarvamTtsLanguageCode>(["en-IN", "hi-IN", "ta-IN"]);

/**
 * Strips RIFF/WAVE header (typically 44 bytes) so raw linear16 PCM frames can be
 * sent cleanly to Exotel AgentStream without corrupting telephony playback.
 */
export function stripWavHeaderIfPresent(buf: Buffer): Buffer {
  if (
    buf.length > 44 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WAVE"
  ) {
    // Walk subchunks to find exact `data` chunk start
    let offset = 12;
    while (offset + 8 <= buf.length) {
      const chunkId = buf.subarray(offset, offset + 4).toString("ascii");
      const chunkSize = buf.readUInt32LE(offset + 4);
      if (chunkId === "data") {
        return buf.subarray(offset + 8);
      }
      offset += 8 + chunkSize;
    }
    return buf.subarray(44);
  }
  return buf;
}

/**
 * Wraps raw mono 16-bit signed linear PCM in a standard 44-byte RIFF/WAVE header
 * so browsers can play Bulbul v4 Flash audio natively via AudioContext / decodeAudioData.
 */
export function pcmToWavBuffer(pcmBuffer: Buffer, sampleRate: 8000 | 16000): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;

  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM audio format
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

export class SarvamTtsClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly sampleRate: 8000 | 16000;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: SarvamTtsConfig) {
    const model = config.model ?? REQUIRED_TTS_MODEL;
    if (model !== REQUIRED_TTS_MODEL) {
      throw new Error(
        `SARVAM_TTS_MODEL must be '${REQUIRED_TTS_MODEL}' (never fallback to bulbul:v3); received '${model}'`,
      );
    }
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl ?? "https://api.sarvam.ai").replace(/\/+$/, "");
    this.model = model;
    this.sampleRate = config.sampleRate ?? 8000;
    this.timeoutMs = config.timeoutMs ?? 15_000;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  /**
   * Calls Sarvam streaming TTS (`POST /text-to-speech/stream`) explicitly pinned
   * to `bulbul:v4-flash` outputting 8000 Hz mono linear16 PCM for telephony.
   */
  async synthesize(req: SynthesizeRequest): Promise<SynthesizeResult> {
    if (!this.apiKey) {
      throw new Error("SARVAM_API_KEY is not configured for Bulbul v4 Flash TTS");
    }
    if (!ALLOWED_LANG_CODES.has(req.languageCode)) {
      throw new Error(`Unsupported TTS language_code: ${req.languageCode}`);
    }
    if (!req.speaker || !/^[a-z0-9_]+$/i.test(req.speaker)) {
      throw new Error("A valid Bulbul v4 Flash speaker ID from the official catalogue is required");
    }
    const text = req.text.trim();
    if (!text) {
      throw new Error("TTS text cannot be empty");
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await this.fetchFn(`${this.baseUrl}/text-to-speech/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "api-subscription-key": this.apiKey,
        },
        body: JSON.stringify({
          text: text.slice(0, 3500),
          language_code: req.languageCode,
          model: this.model,
          speaker: req.speaker,
          speech_sample_rate: this.sampleRate,
          output_audio_codec: "linear16",
          pace: req.pace ?? 1.0,
          pitch: req.pitch ?? 0,
          loudness: req.loudness ?? 1.0,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        logger.warn("Sarvam Bulbul v4 Flash TTS failed", {
          statusCode: res.status,
          languageCode: req.languageCode,
          model: this.model,
        });
        throw new Error(`Sarvam TTS failed with HTTP ${res.status}`);
      }

      const rawBytes = Buffer.from(await res.arrayBuffer());
      const pcmBuffer = stripWavHeaderIfPresent(rawBytes);

      return {
        pcmBuffer,
        sampleRate: this.sampleRate,
        characters: text.length,
        model: this.model,
      };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }
}
