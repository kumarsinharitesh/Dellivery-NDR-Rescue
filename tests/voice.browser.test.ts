import http from "node:http";
import WebSocket from "ws";
import { describe, expect, it } from "vitest";
import {
  BROWSER_VOICE_WS_PATH,
  attachBrowserVoiceGateway,
  resolveBrowserTtsTarget,
} from "../backend/src/integrations/voice/browserVoice.gateway.js";
import { evaluateVoiceComplianceGate } from "../backend/src/integrations/voice/compliance.js";
import { pcmToWavBuffer, stripWavHeaderIfPresent } from "../backend/src/integrations/sarvam/speech/tts.client.js";
import { SarvamRealtimeSttClient } from "../backend/src/integrations/sarvam/speech/stt.client.js";
import { getEnv } from "../backend/src/config/env.js";

describe("In-browser multilingual voice chat", () => {
  it("wraps mono linear16 PCM into a valid RIFF/WAVE header that round-trips cleanly", () => {
    const pcm = Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08]);
    const wav = pcmToWavBuffer(pcm, 8000);

    expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wav.subarray(8, 12).toString("ascii")).toBe("WAVE");
    expect(wav.readUInt32LE(24)).toBe(8000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.length).toBe(44 + pcm.length);

    const stripped = stripWavHeaderIfPresent(wav);
    expect(stripped.equals(pcm)).toBe(true);
  });

  it("maps EN/HI/Hinglish/TA speakers honestly without fabricating a Tamil speaker", () => {
    const baseEnv = {
      VOICE_SPEAKER_ENGLISH: "simran_en_customer",
      VOICE_SPEAKER_HINDI: "ritu_hi_customer",
      VOICE_SPEAKER_TAMIL: "",
    };

    expect(resolveBrowserTtsTarget("english", baseEnv)).toEqual({
      languageCode: "en-IN",
      speaker: "simran_en_customer",
    });
    expect(resolveBrowserTtsTarget("hindi", baseEnv)).toEqual({
      languageCode: "hi-IN",
      speaker: "ritu_hi_customer",
    });
    expect(resolveBrowserTtsTarget("hinglish", baseEnv)).toEqual({
      languageCode: "hi-IN",
      speaker: "ritu_hi_customer",
    });
    expect(resolveBrowserTtsTarget("tamil", baseEnv)).toEqual({
      languageCode: "ta-IN",
      speaker: null,
      reasonIfUnavailable: "TAMIL_SPEAKER_NOT_CONFIGURED",
    });
    expect(
      resolveBrowserTtsTarget("tamil", baseEnv, { voiceSpeakerTamil: "brand_verified_ta" }),
    ).toEqual({
      languageCode: "ta-IN",
      speaker: "brand_verified_ta",
    });
  });

  it("separates partial and final transcripts in Saaras v4 STT client", () => {
    const client = new SarvamRealtimeSttClient({
      apiKey: "test-key",
      model: "saaras:v4",
      sampleRate: 8000,
    });
    const events: Array<{ type: string; text: string; languageCode: string | null }> = [];
    const errors: string[] = [];
    client.setHandlers({
      onTranscript: (ev) => events.push(ev),
      onError: (err) => errors.push(err.message),
    });

    // Non-transcript control frames are ignored cleanly
    expect(client.handleMessage(JSON.stringify({ event: "session.begin", config: {} }))).toBeNull();
    expect(client.handleMessage(JSON.stringify({ event: "vad.speech_start", confidence: 0.97 }))).toBeNull();

    // Real Saaras v4 WS schema (`text` + `language`)
    client.handleMessage(
      JSON.stringify({ event: "transcript.partial", text: "Please deliver", language: "en-IN" }),
    );
    client.handleMessage(
      JSON.stringify({
        event: "transcript.final",
        text: "Please deliver my parcel tomorrow morning.",
        language: "en-IN",
      }),
    );

    // Backwards-compatible fallback shapes (`transcript` + `language_code`)
    client.handleMessage(JSON.stringify({ type: "partial", transcript: "kal sub" }));
    client.handleMessage(
      JSON.stringify({ type: "final", transcript: "kal subah bhej dena", language_code: "hi-IN" }),
    );

    // Fatal error event invokes onError without fabricating a transcript
    expect(
      client.handleMessage(
        JSON.stringify({ event: "error", code: "invalid_request", is_fatal: true, message: "bad frame" }),
      ),
    ).toBeNull();

    expect(events).toEqual([
      { type: "partial", text: "Please deliver", languageCode: "en-IN" },
      { type: "final", text: "Please deliver my parcel tomorrow morning.", languageCode: "en-IN" },
      { type: "partial", text: "kal sub", languageCode: null },
      { type: "final", text: "kal subah bhej dena", languageCode: "hi-IN" },
    ]);
    expect(errors).toEqual(["bad frame"]);
  });

  it("sends audio using the official Saaras v4 audio_input event schema", () => {
    const client = new SarvamRealtimeSttClient({
      apiKey: "test-key",
      model: "saaras:v4",
      sampleRate: 8000,
    });
    const sent: string[] = [];
    (client as unknown as { ws: { readyState: number; send: (s: string) => void } }).ws = {
      readyState: WebSocket.OPEN,
      send: (s: string) => sent.push(s),
    };

    expect(client.sendPcmAudioBase64("AAAA")).toBe(true);
    expect(JSON.parse(sent[0] ?? "{}")).toEqual({
      event: "audio_input",
      audio: "AAAA",
    });
  });

  it("rejects unauthenticated and invalid-token WebSocket upgrades with 401", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200);
      res.end("ok");
    });
    attachBrowserVoiceGateway(server);

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    try {
      const noTokStatus = await new Promise<number | null>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}${BROWSER_VOICE_WS_PATH}`);
        ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? null));
        ws.on("error", () => undefined);
      });
      expect(noTokStatus).toBe(401);

      const badTokStatus = await new Promise<number | null>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}${BROWSER_VOICE_WS_PATH}?token=demo-token`);
        ws.on("unexpected-response", (_req, res) => resolve(res.statusCode ?? null));
        ws.on("error", () => undefined);
      });
      expect(badTokStatus).toBe(401);
    } finally {
      server.close();
    }
  });

  it("leaves Exotel VOICE_PROVIDER=mock and TRAI 1601 compliance gate completely unchanged", () => {
    const env = getEnv();
    expect(env.VOICE_PROVIDER).toBe("mock");
    const gate = evaluateVoiceComplianceGate({ env });
    expect(gate.allowed).toBe(false);
    expect(gate.mode).toBe("mock_only");
    expect(gate.reasons).toContain("VOICE_PROVIDER_IS_MOCK");
  });
});
