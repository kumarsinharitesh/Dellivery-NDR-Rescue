import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../backend/src/app.js";
import { loadEnv, resetEnvCache, rootEnvPath } from "../backend/src/config/env.js";
import { decryptPii, encryptPii, hashPhone, normalizeIndianPhone } from "../backend/src/utils/crypto.js";
import { redactString, redactValue } from "../backend/src/utils/redact.js";

const TEST_JWT_SECRET = "test-jwt-secret-must-be-at-least-32-chars-long";
const TEST_CUSTOMER_SECRET = "test-customer-secret-at-least-32-chars-long";
const TEST_ENC_KEY = "test-encryption-key-at-least-32-chars-long";

describe("Phase 1 Backend Foundation", () => {
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL =
      process.env.DATABASE_URL ??
      "postgresql://dellivery:dellivery_dev@127.0.0.1:5432/dellivery_ndr_rescue?schema=public";
    process.env.APP_ENCRYPTION_KEY = TEST_ENC_KEY;
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.CUSTOMER_TOKEN_SECRET = TEST_CUSTOMER_SECRET;
    process.env.PHONE_HASH_PEPPER = "test-phone-hash-pepper-123456";
    process.env.TMS_BASE_URL = "https://d2fx6o52qv8n2b.cloudfront.net";
    process.env.ENABLE_EVAL_ENDPOINTS = "false";
    resetEnvCache();
    app = createApp();
  });

  it("validates environment variables strictly and resolves root .env path", () => {
    expect(() => loadEnv({})).toThrow(/Invalid environment configuration/);
    expect(rootEnvPath.endsWith(".env")).toBe(true);
    expect(rootEnvPath).not.toContain("backend");

    const base = {
      DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
      APP_ENCRYPTION_KEY: TEST_ENC_KEY,
      JWT_SECRET: TEST_JWT_SECRET,
      CUSTOMER_TOKEN_SECRET: TEST_CUSTOMER_SECRET,
    };
    expect(loadEnv({ ...base, PHONE_HASH_PEPPER: "" }).PHONE_HASH_PEPPER).toBeUndefined();
    expect(() => loadEnv({ ...base, PHONE_HASH_PEPPER: "too-short" })).toThrow(/PHONE_HASH_PEPPER/);
  });

  it("redacts PII and secrets recursively", () => {
    const masked = redactString("Call +91 9876543210 or email user@example.com Bearer supersecret");
    expect(masked).not.toContain("9876543210");
    expect(masked).not.toContain("user@example.com");
    expect(masked).not.toContain("supersecret");

    const obj = redactValue({
      phone: "9876543210",
      addressLine1: "Flat 302",
      apiKey: "sk-123",
      safeField: "ok",
    });
    expect(obj).toEqual({
      phone: "[REDACTED]",
      addressLine1: "[REDACTED]",
      apiKey: "[REDACTED]",
      safeField: "ok",
    });
  });

  it("encrypts/decrypts PII with AES-256-GCM and hashes Indian phones consistently", () => {
    const secretText = "Flat 302, Sector 21, Bengaluru";
    const enc = encryptPii(secretText, TEST_ENC_KEY);
    expect(enc.toString("utf8")).not.toContain("Flat 302");
    expect(decryptPii(enc, TEST_ENC_KEY)).toBe(secretText);

    expect(normalizeIndianPhone("9876543210")).toBe("+919876543210");
    expect(hashPhone("9876543210", "pepper-1234567890")).toBe(
      hashPhone("+91 98765 43210", "pepper-1234567890"),
    );
  });

  it("attaches X-Correlation-Id on every response and returns 404 JSON on unknown routes", async () => {
    const res = await request(app).get("/api/v1/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.headers["x-correlation-id"]).toBeTruthy();
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("rejects unauthenticated ops routes with 401", async () => {
    const res = await request(app).get("/api/v1/shipments");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHORIZED");
  });

  it("enforces role authorization on privileged ops endpoints", async () => {
    const agentToken = jwt.sign(
      { sub: "op-1", name: "Agent", role: "ops_agent" },
      TEST_JWT_SECRET,
      { expiresIn: "1h" },
    );
    const res = await request(app)
      .post("/api/v1/voice/calls")
      .set("Authorization", `Bearer ${agentToken}`)
      .send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("validates webhook request payloads with Zod and returns honest 501 (not fake success)", async () => {
    const badRes = await request(app).post("/api/v1/webhooks/tms/ndr").send({});
    expect(badRes.status).toBe(400);
    expect(badRes.body.error.code).toBe("BAD_REQUEST");

    const validRes = await request(app)
      .post("/api/v1/webhooks/tms/ndr")
      .send({ ndr_id: "NDR-TEST-1", awb: "AWB-TEST-1" });
    expect(validRes.status).toBe(501);
    expect(validRes.body.error.code).toBe("NOT_IMPLEMENTED");
  });

  it("rejects customer session routes without a valid customer conversation token", async () => {
    const res = await request(app).get("/api/v1/conversations/session/me");
    expect(res.status).toBe(401);
  });

  it("reports honest /health response without faking DB status", async () => {
    const res = await request(app).get("/health");
    expect([200, 503]).toContain(res.status);
    expect(res.body).toHaveProperty("database.connected");
    expect(res.body.service).toBe("dellivery-ndr-rescue-backend");
  }, 10_000);
});
