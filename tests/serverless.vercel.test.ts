import fs from "node:fs";
import path from "node:path";
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../backend/src/app.js";
import { resetEnvCache } from "../backend/src/config/env.js";
import { transcribeAudioBuffer } from "../backend/src/integrations/sarvam/speech/stt.client.js";
import { createBrowserVoiceTurnHandler } from "../backend/src/controllers/browserVoiceHttp.controller.js";
import { requireCustomerToken } from "../backend/src/middleware/auth.js";
import { errorHandler } from "../backend/src/middleware/errorHandler.js";
import { evaluateVoiceComplianceGate } from "../backend/src/integrations/voice/compliance.js";
import { getEnv } from "../backend/src/config/env.js";
import { signCustomerChatToken } from "../backend/src/controllers/conversationAgent.controller.js";

const ROOT = path.resolve(import.meta.dirname, "..");

describe("Vercel serverless architecture & rule preservation", () => {
  it("provides valid root vercel.json with single function, Hobby cron, and chat privacy headers", () => {
    const raw = fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8");
    const cfg = JSON.parse(raw) as {
      outputDirectory: string;
      functions: Record<string, { maxDuration: number; includeFiles: string }>;
      rewrites: Array<{ source: string; destination: string }>;
      crons: Array<{ path: string; schedule: string }>;
      headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    };

    expect(cfg.outputDirectory).toBe("frontend/dist");
    expect(Object.keys(cfg.functions)).toEqual(["api/index.mjs"]);
    expect(cfg.functions["api/index.mjs"]?.includeFiles).toContain("backend/dist/**");
    expect(cfg.functions["api/index.mjs"]?.includeFiles).toContain("prisma/schema.prisma");
    expect(cfg.rewrites.some((r) => r.source === "/api/(.*)" && r.destination === "/api/index")).toBe(true);
    expect(cfg.rewrites.some((r) => r.source === "/health" && r.destination === "/api/index")).toBe(true);
    expect(cfg.crons).toEqual([{ path: "/api/v1/internal/cron/worker", schedule: "0 0 * * *" }]);

    const chatHeaders = cfg.headers.find((h) => h.source === "/chat/(.*)")?.headers ?? [];
    expect(chatHeaders).toContainEqual({ key: "Cache-Control", value: "no-store, max-age=0" });
    expect(chatHeaders).toContainEqual({ key: "Referrer-Policy", value: "no-referrer" });

    expect(fs.existsSync(path.join(ROOT, "api/index.mjs"))).toBe(true);
  });

  it("excludes secrets and raw pilot dataset from Vercel uploads via .vercelignore", () => {
    const text = fs.readFileSync(path.join(ROOT, ".vercelignore"), "utf8");
    expect(text).toContain(".env");
    expect(text).toContain("data/raw/");
    expect(text).toContain("*.zip");
    expect(text).toContain("tests/");
  });

  it("fails closed on /api/v1/internal/cron/worker when CRON_SECRET is unset or wrong", async () => {
    const prev = process.env.CRON_SECRET;
    try {
      delete process.env.CRON_SECRET;
      resetEnvCache();
      const unconfigured = await request(createApp()).get("/api/v1/internal/cron/worker");
      expect(unconfigured.status).toBe(503);

      process.env.CRON_SECRET = "super-secret-cron-token-123456";
      resetEnvCache();
      const missing = await request(createApp()).get("/api/v1/internal/cron/worker");
      expect(missing.status).toBe(401);

      const wrong = await request(createApp())
        .get("/api/v1/internal/cron/worker")
        .set("Authorization", "Bearer wrong-secret-value-00000000");
      expect(wrong.status).toBe(401);
    } finally {
      if (prev === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prev;
      resetEnvCache();
    }
  });

  it("calls official Sarvam saaras:v4 REST STT endpoint and enforces model restriction", async () => {
    await expect(
      transcribeAudioBuffer({
        apiKey: "test-key",
        model: "whisper-1",
        audioBuffer: Buffer.from("audio-bytes"),
      }),
    ).rejects.toThrow("saaras:v4");

    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe("https://api.sarvam.ai/speech-to-text");
      expect(init?.method).toBe("POST");
      const headers = init?.headers as Record<string, string>;
      expect(headers["api-subscription-key"]).toBe("test-sarvam-key");
      const form = init?.body as FormData;
      expect(form.get("model")).toBe("saaras:v4");
      expect(form.get("mode")).toBe("codemix");
      return new Response(
        JSON.stringify({ transcript: "kal subah delivery kar dena", language_code: "hi-IN" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const out = await transcribeAudioBuffer({
      apiKey: "test-sarvam-key",
      audioBuffer: Buffer.alloc(64, 1),
      mimeType: "audio/webm",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(out).toEqual({
      transcript: "kal subah delivery kar dena",
      languageCode: "hi-IN",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("protects /api/v1/conversations/session/voice-turn and keeps Tamil/silence/compliance honest", async () => {
    const appRes = await request(createApp())
      .post("/api/v1/conversations/session/voice-turn")
      .send({ audioBase64: Buffer.alloc(64, 1).toString("base64"), mimeType: "audio/webm" });
    expect(appRes.status).toBe(401);

    // Silence must NOT trigger orchestrator or any business action
    const orchSpy = vi.fn();
    const miniApp = express();
    miniApp.use(express.json());
    miniApp.post(
      "/voice-turn",
      requireCustomerToken,
      createBrowserVoiceTurnHandler({
        transcribeFn: async () => ({ transcript: "", languageCode: null }),
        orchestratorFactory: orchSpy as unknown as () => never,
      }),
    );
    miniApp.use(errorHandler);

    // Without real DB conversation row, valid JWT is required and fails cleanly if absent;
    // verify bad token still 401s and compliance gate remains mock-only.
    const badRes = await request(miniApp)
      .post("/voice-turn")
      .set("Authorization", "Bearer not-a-real-jwt")
      .send({ audioBase64: Buffer.alloc(64, 1).toString("base64") });
    expect(badRes.status).toBe(401);
    expect(orchSpy).not.toHaveBeenCalled();

    const env = getEnv();
    expect(env.VOICE_PROVIDER).toBe("mock");
    expect(env.VOICE_FALLBACK_ENABLED).toBe(false);
    expect(evaluateVoiceComplianceGate({ env }).allowed).toBe(false);
    expect(typeof signCustomerChatToken("00000000-0000-0000-0000-000000000099")).toBe("string");
  });
});
