import { describe, expect, it } from "vitest";
import { ExotelVoiceProvider } from "../backend/src/integrations/voice/exotel.provider.js";

describe("Voice Webhook Normalization", () => {
  const exotel = new ExotelVoiceProvider({
    baseUrl: "https://api.in.exotel.com",
    accountSid: "sid",
    apiKey: "key",
    apiToken: "tok",
    callerId: "011",
  });

  it("normalizes ringing, answered, completed, no-answer, busy, and failed callbacks deterministically", () => {
    const r = exotel.handleStatusWebhook({ CallSid: "EX1", Status: "ringing" });
    const a = exotel.handleStatusWebhook({ CallSid: "EX1", Status: "in-progress" });
    const c = exotel.handleStatusWebhook({ CallSid: "EX1", Status: "completed", Duration: "42" });
    const na = exotel.handleStatusWebhook({ CallSid: "EX1", Status: "no-answer" });
    const b = exotel.handleStatusWebhook({ CallSid: "EX1", Status: "busy" });
    const f = exotel.handleStatusWebhook({ CallSid: "EX1", Status: "failed" });

    expect(r.eventType).toBe("ringing");
    expect(a.eventType).toBe("answered");
    expect(c.terminalStatus).toBe("completed");
    expect(c.durationSec).toBe(42);
    expect(na.terminalStatus).toBe("no_answer");
    expect(b.terminalStatus).toBe("busy");
    expect(f.terminalStatus).toBe("failed");

    // Duplicate callback produces identical eventKey for deduplication
    const cDup = exotel.handleStatusWebhook({ CallSid: "EX1", Status: "completed", Duration: "42" });
    expect(cDup.eventKey).toBe(c.eventKey);
  });
});
