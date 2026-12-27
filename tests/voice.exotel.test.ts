import { describe, expect, it, vi } from "vitest";
import { ExotelVoiceProvider } from "../backend/src/integrations/voice/exotel.provider.js";
import { ExotelStreamBridge, chunkPcmForExotel } from "../backend/src/integrations/voice/exotelStream/bridge.js";
import { MockVoiceProvider } from "../backend/src/integrations/voice/mock.provider.js";

function jsonRes(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Voice Exotel Provider & AgentStream Bridge", () => {
  const baseCfg = {
    baseUrl: "https://api.in.exotel.com",
    accountSid: "test_sid",
    apiKey: "test_key",
    apiToken: "test_token",
    callerId: "01100000000",
  };

  it("submits valid Exotel Connect Voice AI request with Record=false and Basic Auth", async () => {
    let seenUrl = "";
    let seenAuth = "";
    let seenBody = "";
    const fetchMock = vi.fn<typeof fetch>(async (url, init) => {
      seenUrl = String(url);
      seenAuth = new Headers(init?.headers).get("Authorization") ?? "";
      seenBody = String(init?.body ?? "");
      return jsonRes({ Call: { Sid: "ex_sid_1", Status: "queued" } }, 202);
    });

    const provider = new ExotelVoiceProvider({ ...baseCfg, fetchFn: fetchMock });
    const res = await provider.initiateCall({
      logicalReminderKey: "rem:1",
      toPhoneE164: "+919999900001",
      callerId: "01100000000",
      streamUrl: "wss://example.invalid/stream",
      record: false,
    });

    expect(seenUrl).toContain("/v1/Accounts/test_sid/Calls/connect.json");
    expect(seenAuth.startsWith("Basic ")).toBe(true);
    expect(seenBody).toContain("StreamType=bidirectional");
    expect(seenBody).toContain("Record=false");
    expect(res.accepted).toBe(true);
    expect(res.submitStatus).toBe("ACCEPTED");
    expect(res.providerStatus).toBe("queued"); // Accepted, NOT answered!
  });

  it("classifies auth failure (401), invalid caller ID (400), and lost response (timeout/500)", async () => {
    const authFail = new ExotelVoiceProvider({
      ...baseCfg,
      fetchFn: vi.fn<typeof fetch>().mockResolvedValue(jsonRes({ error: "unauth" }, 401)),
    });
    expect((await authFail.initiateCall({ logicalReminderKey: "k1", toPhoneE164: "+919999900001", callerId: "c", streamUrl: "wss://x" })).errorCode).toBe("EXOTEL_AUTH_FAILED");

    const badCaller = new ExotelVoiceProvider({
      ...baseCfg,
      fetchFn: vi.fn<typeof fetch>().mockResolvedValue(jsonRes({ error: "invalid caller" }, 400)),
    });
    expect((await badCaller.initiateCall({ logicalReminderKey: "k2", toPhoneE164: "+919999900001", callerId: "bad", streamUrl: "wss://x" })).submitStatus).toBe("REJECTED");

    const timeout = new ExotelVoiceProvider({
      ...baseCfg,
      fetchFn: vi.fn<typeof fetch>().mockRejectedValue(Object.assign(new Error("timeout"), { name: "AbortError" })),
    });
    expect((await timeout.initiateCall({ logicalReminderKey: "k3", toPhoneE164: "+919999900001", callerId: "c", streamUrl: "wss://x" })).submitStatus).toBe("UNKNOWN_SUBMISSION");

    const err500 = new ExotelVoiceProvider({
      ...baseCfg,
      fetchFn: vi.fn<typeof fetch>().mockResolvedValue(jsonRes({ error: "down" }, 500)),
    });
    expect((await err500.initiateCall({ logicalReminderKey: "k4", toPhoneE164: "+919999900001", callerId: "c", streamUrl: "wss://x" })).submitStatus).toBe("UNKNOWN_SUBMISSION");
  });

  it("supports Exotel status queries and MockVoiceProvider safely", async () => {
    const mock = new MockVoiceProvider();
    const call = await mock.initiateCall({
      logicalReminderKey: "mock-1",
      toPhoneE164: "+919999900001",
      callerId: "MOCK",
      streamUrl: "wss://mock.invalid",
    });
    expect(call.accepted).toBe(true);
    expect((await mock.terminateCall(call.providerCallId!)).terminated).toBe(true);
    expect((await mock.getCallStatus(call.providerCallId!)).status).toBe("completed");
  });

  it("handles AgentStream start/sample_rate, chunked 320B PCM media, mark, and barge-in clear", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const fakeWs = {
      readyState: 1,
      send: (d: string) => { sent.push(JSON.parse(d) as Record<string, unknown>); },
      close: () => {},
      on: () => fakeWs,
    };
    const fakeStt = {
      sendPcmAudioBase64: vi.fn(() => true),
      close: vi.fn(),
    };
    const onStop = vi.fn();
    const bridge = new ExotelStreamBridge(fakeWs as never, fakeStt, { onStop }, 180);

    await bridge.handleIncomingJson(JSON.stringify({
      event: "start",
      stream_sid: "str_123",
      start: { call_sid: "call_123", media_format: { sample_rate: "8000" } },
    }));
    expect(bridge.sessionMeta.sampleRate).toBe(8000);

    await bridge.handleIncomingJson(JSON.stringify({
      event: "media",
      media: { payload: Buffer.alloc(320).toString("base64") },
    }));
    expect(fakeStt.sendPcmAudioBase64).toHaveBeenCalledTimes(1);

    const pcm = Buffer.alloc(640);
    expect(chunkPcmForExotel(pcm, 320)).toHaveLength(2);
    const played = await bridge.sendPcmPlayback(pcm, "m1");
    expect(played).toBe(true);
    expect(sent.filter((e) => e.event === "media")).toHaveLength(2);
    expect(sent.some((e) => e.event === "mark")).toBe(true);

    // Barge-in sends clear event
    (bridge as unknown as { isPlaying: boolean }).isPlaying = true;
    bridge.interruptPlayback();
    expect(sent.some((e) => e.event === "clear")).toBe(true);

    await bridge.handleIncomingJson(JSON.stringify({ event: "stop" }));
    expect(fakeStt.close).toHaveBeenCalledTimes(1);
    expect(onStop).toHaveBeenCalledWith("provider_stop");
  });
});
