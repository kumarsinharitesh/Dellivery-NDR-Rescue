import { describe, expect, it, vi } from "vitest";
import { SarvamRealtimeSttClient } from "../backend/src/integrations/sarvam/speech/stt.client.js";
import {
  SarvamTtsClient,
  stripWavHeaderIfPresent,
} from "../backend/src/integrations/sarvam/speech/tts.client.js";

describe("Voice Sarvam Saaras v4 STT & Bulbul v4 Flash TTS", () => {
  it("enforces saaras:v4 model and separates partial vs final transcripts without fabricating silence", () => {
    expect(() => new SarvamRealtimeSttClient({ apiKey: "k", model: "saaras:v2" })).toThrow();

    const received: Array<{ type: string; text: string }> = [];
    const stt = new SarvamRealtimeSttClient({ apiKey: "k", model: "saaras:v4" });
    stt.setHandlers({ onTranscript: (ev) => received.push({ type: ev.type, text: ev.text }) });

    // Silence yields null
    expect(stt.handleMessage(JSON.stringify({ type: "final", data: { transcript: "   " } }))).toBeNull();
    // Partial transcript
    expect(stt.handleMessage(JSON.stringify({ type: "partial", data: { transcript: "kal su" } }))?.type).toBe("partial");
    // Final Devanagari Hindi transcript
    expect(stt.handleMessage(JSON.stringify({ type: "final", data: { transcript: "कल सुबह डिलीवरी करें", language_code: "hi-IN" } }))?.type).toBe("final");
    // Final Tamil transcript
    expect(stt.handleMessage(JSON.stringify({ type: "final", data: { transcript: "நாளை காலை வாருங்கள்", language_code: "ta-IN" } }))?.type).toBe("final");
    expect(received).toHaveLength(3);
  });

  it("enforces bulbul:v4-flash (never fallback to bulbul:v3), validates speaker/lang, and strips WAV headers", async () => {
    expect(() => new SarvamTtsClient({ apiKey: "k", model: "bulbul:v3" })).toThrow();

    // Build synthetic RIFF/WAVE header + 320B PCM body
    const header = Buffer.alloc(44);
    header.write("RIFF", 0, "ascii");
    header.writeUInt32LE(356, 4);
    header.write("WAVE", 8, "ascii");
    header.write("data", 36, "ascii");
    header.writeUInt32LE(320, 40);
    const wav = Buffer.concat([header, Buffer.alloc(320, 1)]);
    expect(stripWavHeaderIfPresent(wav)).toHaveLength(320);

    let sentBody: Record<string, unknown> = {};
    const fetchMock = vi.fn<typeof fetch>(async (_u, init) => {
      sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(wav, { status: 200 });
    });

    const tts = new SarvamTtsClient({ apiKey: "k", model: "bulbul:v4-flash", fetchFn: fetchMock });
    const out = await tts.synthesize({
      text: "Hello from Dellivery",
      languageCode: "en-IN",
      speaker: "simran_en_customer",
    });
    expect(sentBody.model).toBe("bulbul:v4-flash");
    expect(sentBody.output_audio_codec).toBe("linear16");
    expect(out.pcmBuffer).toHaveLength(320);

    await expect(
      tts.synthesize({ text: "Hi", languageCode: "fr-FR" as never, speaker: "simran_en_customer" }),
    ).rejects.toThrow(/Unsupported TTS language_code/);

    await expect(
      tts.synthesize({ text: "Hi", languageCode: "en-IN", speaker: "bad speaker!" }),
    ).rejects.toThrow(/speaker/);

    const errTts = new SarvamTtsClient({
      apiKey: "k",
      fetchFn: vi.fn<typeof fetch>().mockResolvedValue(new Response("err", { status: 503 })),
    });
    await expect(
      errTts.synthesize({ text: "Hi", languageCode: "hi-IN", speaker: "ritu_hi_customer" }),
    ).rejects.toThrow(/503/);
  });
});
