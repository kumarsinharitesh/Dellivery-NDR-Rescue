import { describe, expect, it, vi } from "vitest";
import { TmsClient } from "../backend/src/integrations/tms/client.js";
import {
  hashApiKeyIdentifier,
  type RateLimiterPort,
  type TmsRateLimiterMetrics,
} from "../backend/src/integrations/tms/rateLimiter.js";
import {
  TmsApiError,
  computeJitteredBackoffMs,
  parseRetryAfterMs,
} from "../backend/src/integrations/tms/retry.js";
import { canonicalPayloadFingerprint } from "../backend/src/services/tmsWrite.service.js";
import {
  getIstDateParts,
  validateReattemptRequest,
} from "../backend/src/validators/reattempt.validator.js";

function makeMockLimiter(): RateLimiterPort & {
  calls: number;
  retries: number;
  last429Ms: number | null;
} {
  const state = { calls: 0, retries: 0, last429Ms: null as number | null };
  return {
    get calls() {
      return state.calls;
    },
    get retries() {
      return state.retries;
    },
    get last429Ms() {
      return state.last429Ms;
    },
    async acquireSlot() {
      state.calls += 1;
      return { waitedMs: 0 };
    },
    async register429(retryAfterMs: number) {
      state.last429Ms = retryAfterMs;
    },
    async recordRetry() {
      state.retries += 1;
    },
    async getMetrics(): Promise<TmsRateLimiterMetrics> {
      return {
        apiKeyHashPrefix: "mock-prefix",
        requestCount: state.calls,
        totalRequests: state.calls,
        totalWaitMs: 0,
        total429s: state.last429Ms === null ? 0 : 1,
        totalRetries: state.retries,
        nextAllowedAt: new Date().toISOString(),
        blockedUntil: null,
      };
    },
  };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("Phase 2 TMS Failure Handling & Business Rules", () => {
  it("parses Retry-After in both delta-seconds and HTTP-date formats", () => {
    const now = Date.parse("2026-12-25T10:00:00.000Z");
    expect(parseRetryAfterMs("7", now)).toBe(7000);
    expect(parseRetryAfterMs("Fri, 25 Dec 2026 10:00:12 GMT", now)).toBe(12000);
    expect(parseRetryAfterMs("Fri, 25 Dec 2026 09:59:50 GMT", now)).toBe(0);
    expect(parseRetryAfterMs("invalid-value", now)).toBeNull();
  });

  it("handles HTTP 429 with Retry-After delta-seconds and retries cleanly", async () => {
    const limiter = makeMockLimiter();
    const sleeps: number[] = [];
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ error: "rate_limited" }, 429, { "Retry-After": "3" }))
      .mockResolvedValueOnce(jsonResponse({ pincode: "400013", valid: true, serviceable: true }, 200));

    const client = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "secret-key-not-logged",
      maxRetries: 2,
      rateLimiter: limiter,
      fetchFn: fetchMock,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
    });

    const result = await client.checkPincode("400013");
    expect(result.serviceable).toBe(true);
    expect(limiter.last429Ms).toBe(3000);
    expect(limiter.retries).toBe(1);
    expect(sleeps[0]).toBe(3000);
  });

  it("handles HTTP 429 with Retry-After HTTP-date", async () => {
    const limiter = makeMockLimiter();
    const futureDate = new Date(Date.now() + 5000).toUTCString();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ error: "rate_limited" }, 429, { "Retry-After": futureDate }),
      )
      .mockResolvedValueOnce(jsonResponse({ pincode: "560038", valid: true, serviceable: true }, 200));

    const client = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "secret-key",
      maxRetries: 2,
      rateLimiter: limiter,
      fetchFn: fetchMock,
      sleepFn: async () => {},
    });

    const res = await client.checkPincode("560038");
    expect(res.valid).toBe(true);
    expect(limiter.last429Ms).not.toBeNull();
    expect(limiter.last429Ms!).toBeGreaterThan(2000);
  });

  it("retries HTTP 500 and 503 with bounded backoff while preserving Idempotency-Key", async () => {
    const limiter = makeMockLimiter();
    const seenKeys: Array<string | null> = [];
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) => {
      const headers = new Headers(init?.headers);
      seenKeys.push(headers.get("Idempotency-Key"));
      if (seenKeys.length === 1) return jsonResponse({ error: "err" }, 500);
      if (seenKeys.length === 2) return jsonResponse({ error: "unavail" }, 503);
      return jsonResponse({
        awb: "AWB1",
        status: "REATTEMPT_SCHEDULED",
        next_attempt: { date: "2026-12-26", slot: "morning" },
        address: { line1: "Flat 1", city: "Mumbai", pincode: "400013" },
        payment_mode: "COD",
        payment_link: null,
        opted_out: false,
      });
    });

    const client = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "secret-key",
      maxRetries: 3,
      rateLimiter: limiter,
      fetchFn: fetchMock,
      sleepFn: async () => {},
    });

    const result = await client.scheduleReattempt(
      "AWB1",
      { date: "2026-12-26", slot: "morning", note: "Customer confirmed" },
      "idem_stable_123",
    );
    expect(result.data.status).toBe("REATTEMPT_SCHEDULED");
    expect(seenKeys).toEqual(["idem_stable_123", "idem_stable_123", "idem_stable_123"]);
    expect(limiter.retries).toBe(2);
    expect(computeJitteredBackoffMs(10, 500, 15_000, () => 0.99)).toBeLessThanOrEqual(15_000);
  });

  it("does NOT retry non-429 4xx errors", async () => {
    const limiter = makeMockLimiter();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ error: "bad_request" }, 400));

    const client = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "secret-key",
      maxRetries: 3,
      rateLimiter: limiter,
      fetchFn: fetchMock,
      sleepFn: async () => {},
    });

    await expect(client.confirmRto("AWB1", "Refused", "idem_4xx")).rejects.toThrow(TmsApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(limiter.retries).toBe(0);
  });

  it("classifies timed-out writes as UNKNOWN_TIMEOUT without blind retry", async () => {
    const limiter = makeMockLimiter();
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(
      Object.assign(new Error("The operation was aborted"), { name: "AbortError" }),
    );

    const client = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "secret-key",
      maxRetries: 3,
      rateLimiter: limiter,
      fetchFn: fetchMock,
      sleepFn: async () => {},
    });

    try {
      await client.scheduleReattempt(
        "AWB1",
        { date: "2026-12-26", slot: "morning", note: "test" },
        "idem_timeout_1",
      );
      expect.unreachable("Should have thrown UNKNOWN_TIMEOUT");
    } catch (err) {
      expect(err).toBeInstanceOf(TmsApiError);
      expect((err as TmsApiError).kind).toBe("UNKNOWN_TIMEOUT");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("classifies dropped/unreadable HTTP 200 write response as UNKNOWN_TIMEOUT", async () => {
    const limiter = makeMockLimiter();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("truncated-json{{{", { status: 200 }),
    );

    const client = new TmsClient({
      baseUrl: "https://tms.example.test",
      apiKey: "secret-key",
      rateLimiter: limiter,
      fetchFn: fetchMock,
    });

    await expect(client.optOutShipment("AWB1", "idem_drop_1")).rejects.toMatchObject({
      kind: "UNKNOWN_TIMEOUT",
    });
  });

  it("hashes API key identifier so plaintext key is never stored in rate limiter", () => {
    const secret = "dlv_live_super_secret_key";
    const hashed = hashApiKeyIdentifier(secret);
    expect(hashed).not.toContain(secret);
    expect(hashed).toHaveLength(64);
  });

  it("enforces Asia/Kolkata re-attempt rules (today..+3, no Sunday, valid slots)", () => {
    // 2026-12-25 10:00 IST is Friday (2026-12-25T04:30:00Z)
    const fridayIst = new Date("2026-12-25T04:30:00Z");
    expect(getIstDateParts(fridayIst).dateStr).toBe("2026-12-25");

    // Valid: today (Fri), +1 (Sat), +3 (Mon)
    expect(
      validateReattemptRequest({ date: "2026-12-25", slot: "morning", note: "ok" }, fridayIst).date,
    ).toBe("2026-12-25");
    expect(
      validateReattemptRequest({ date: "2026-12-26", slot: "afternoon", note: "ok" }, fridayIst)
        .date,
    ).toBe("2026-12-26");
    expect(
      validateReattemptRequest({ date: "2026-12-28", slot: "evening", note: "ok" }, fridayIst).date,
    ).toBe("2026-12-28");

    // Rejected: past, > +3, Sunday, bad slot, empty note
    expect(() =>
      validateReattemptRequest({ date: "2026-12-24", slot: "morning", note: "ok" }, fridayIst),
    ).toThrow(/past/i);
    expect(() =>
      validateReattemptRequest({ date: "2026-12-29", slot: "morning", note: "ok" }, fridayIst),
    ).toThrow(/3-day/i);
    expect(() =>
      validateReattemptRequest({ date: "2026-12-27", slot: "morning", note: "ok" }, fridayIst),
    ).toThrow(/Sunday/i);
    expect(() =>
      validateReattemptRequest({ date: "2026-12-26", slot: "midnight", note: "ok" }, fridayIst),
    ).toThrow();
    expect(() =>
      validateReattemptRequest({ date: "2026-12-26", slot: "morning", note: "" }, fridayIst),
    ).toThrow();
  });

  it("computes deterministic canonical payload fingerprints independent of key order", () => {
    const fp1 = canonicalPayloadFingerprint("ADDRESS_UPDATE", {
      city: "Mumbai",
      pincode: "400013",
      line1: "Flat 1",
      landmark: "ATM",
    });
    const fp2 = canonicalPayloadFingerprint("ADDRESS_UPDATE", {
      landmark: "ATM",
      line1: "Flat 1",
      pincode: "400013",
      city: "Mumbai",
    });
    const fpDifferent = canonicalPayloadFingerprint("ADDRESS_UPDATE", {
      landmark: "School",
      line1: "Flat 1",
      pincode: "400013",
      city: "Mumbai",
    });
    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fpDifferent);
  });
});
