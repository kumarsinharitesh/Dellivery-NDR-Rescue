import { describe, expect, it } from "vitest";
import { resolveAuthoritativeLanguage } from "../backend/src/agents/languageDetection.service.js";
import {
  getVoiceOpeningGreeting,
  isSpokenStopRequest,
  mapLanguageToTtsCode,
  selectConfiguredSpeaker,
} from "../backend/src/agents/voiceSafety.js";
import { loadEnv } from "../backend/src/config/env.js";
import { evaluateVoiceComplianceGate } from "../backend/src/integrations/voice/compliance.js";
import {
  getQuickReplyDatesIst,
  resolveRelativeIstDate,
  sanitizeModelProposedDate,
} from "../backend/src/validators/reattempt.validator.js";

describe("Voice Safety, Compliance Gate & Phase 3 Date/Script Drift Fixes", () => {
  it("recognizes spoken STOP across English, Hinglish, Hindi, and Tamil", () => {
    expect(isSpokenStopRequest("Stop calling me")).toBe(true);
    expect(isSpokenStopRequest("Don't call again")).toBe(true);
    expect(isSpokenStopRequest("Ab mujhe call mat karna")).toBe(true);
    expect(isSpokenStopRequest("मुझे दोबारा कॉल मत करना।")).toBe(true);
    expect(isSpokenStopRequest("எனக்கு மீண்டும் அழைக்க வேண்டாம்")).toBe(true);
    expect(isSpokenStopRequest("Tomorrow afternoon works")).toBe(false);
  });

  it("blocks live Exotel calls when compliance/1601/WSS prerequisites are missing", () => {
    const env = loadEnv({
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      APP_ENCRYPTION_KEY: "x".repeat(32),
      JWT_SECRET: "y".repeat(32),
      CUSTOMER_TOKEN_SECRET: "z".repeat(32),
      VOICE_PROVIDER: "exotel",
      VOICE_FALLBACK_ENABLED: "true",
      VOICE_LEGAL_ENTITY_VERIFIED: "false",
      VOICE_PROVIDER_APPROVED: "false",
      VOICE_CALLER_ID_1601_VERIFIED: "false",
    });
    const gate = evaluateVoiceComplianceGate({ env });
    expect(gate.allowed).toBe(false);
    expect(gate.reasons).toContain("LEGAL_ENTITY_NOT_VERIFIED");
    expect(gate.reasons).toContain("CALLER_ID_1601_NOT_VERIFIED");
    expect(gate.reasons).toContain("PUBLIC_WSS_STREAM_URL_MISSING");
  });

  it("withholds shipment details in opening greeting and discloses automated assistant", () => {
    const en = getVoiceOpeningGreeting("english");
    expect(en.toLowerCase()).toContain("automated voice assistant");
    expect(en.toLowerCase()).not.toContain("kurta");
    expect(en.toLowerCase()).not.toContain("pincode");
    expect(mapLanguageToTtsCode("hinglish")).toBe("hi-IN");
    expect(selectConfiguredSpeaker("tamil", { english: "simran_en_customer", hindi: "ritu_hi_customer", tamil: "" })).toBeNull();
  });

  it("fixes Phase 3 script drift (Devanagari Hindi never forced to Hinglish/Latin)", () => {
    const hi = resolveAuthoritativeLanguage(
      "मैं कल घर पर नहीं था।",
      "hinglish",
      "latin",
      "hi",
    );
    expect(hi).toEqual({ language: "hindi", script: "devanagari", overridden: true });

    const ta = resolveAuthoritativeLanguage(
      "நாளை காலை டெலிவரி செய்யுங்கள்",
      "english",
      "latin",
      "ta",
    );
    expect(ta).toEqual({ language: "tamil", script: "tamil", overridden: true });
  });

  it("fixes Phase 3 historical date hallucinations deterministically in Asia/Kolkata", () => {
    const fridayIst = new Date("2026-12-25T05:00:00Z"); // Fri Dec 25, 2026
    expect(getQuickReplyDatesIst(fridayIst)).toEqual([
      "2026-12-25",
      "2026-12-26",
      "2026-12-28",
    ]); // Sunday 2026-12-27 excluded!

    expect(sanitizeModelProposedDate("2023-12-25", "Deliver tomorrow morning", fridayIst)).toEqual({
      date: "2026-12-26",
      rejectedReason: null,
    });
    expect(sanitizeModelProposedDate("2020-01-01", "Can you come soon?", fridayIst)).toEqual({
      date: null,
      rejectedReason: "HISTORICAL_OR_PAST_DATE",
    });
    expect(sanitizeModelProposedDate("2024-01-01", "Please deliver", fridayIst)).toEqual({
      date: null,
      rejectedReason: "HISTORICAL_OR_PAST_DATE",
    });
    expect(resolveRelativeIstDate("parso bhej dena", fridayIst)).toEqual({
      date: null,
      isSundayRequested: true,
      dayOffset: 2,
    });
  });
});
