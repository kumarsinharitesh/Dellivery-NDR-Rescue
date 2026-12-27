import jwt from "jsonwebtoken";
import request from "supertest";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../backend/src/app.js";
import { resetEnvCache } from "../backend/src/config/env.js";

const TEST_JWT_SECRET = "test-jwt-secret-must-be-at-least-32-chars-long";

describe("Phase 5 Ops Console Auth, RBAC & Customer Privacy Headers", () => {
  let app: ReturnType<typeof createApp>;

  beforeAll(() => {
    process.env.NODE_ENV = "test";
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    process.env.CUSTOMER_TOKEN_SECRET = "test-customer-secret-at-least-32-chars-long";
    process.env.APP_ENCRYPTION_KEY = "test-encryption-key-at-least-32-chars-long";
    process.env.PHONE_HASH_PEPPER = "test-phone-hash-pepper-123456";
    resetEnvCache();
    app = createApp();
  });

  it("issues signed JWT via POST /api/v1/ops/auth/login", async () => {
    const res = await request(app)
      .post("/api/v1/ops/auth/login")
      .send({ email: "ops@dellivery.local", name: "Fatima", role: "ops_lead" });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.role).toBe("ops_lead");
  });

  it("blocks ops_agent from updating brand configurations with 403", async () => {
    const agentToken = jwt.sign(
      { sub: "agent@dellivery.local", name: "Agent", role: "ops_agent" },
      TEST_JWT_SECRET,
      { expiresIn: "1h" },
    );
    const res = await request(app)
      .patch("/api/v1/ops/brands/00000000-0000-0000-0000-000000000001")
      .set("Authorization", `Bearer ${agentToken}`)
      .send({ brandTone: "friendly" });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("FORBIDDEN");
  });

  it("protects handover queue behind authentication", async () => {
    const res = await request(app).get("/api/v1/ops/handover");
    expect(res.status).toBe(401);
  });

  it("sets Cache-Control: no-store and Referrer-Policy: no-referrer on customer session routes", async () => {
    const res = await request(app).get("/api/v1/conversations/session/status");
    expect(res.status).toBe(401);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
  });
});
