import { describe, expect, it } from "vitest";
import { TmsClient } from "../backend/src/integrations/tms/client.js";
import type { RateLimiterPort, TmsRateLimiterMetrics } from "../backend/src/integrations/tms/rateLimiter.js";

function memorySmoothLimiter(minSpacingMs = 200): RateLimiterPort {
  let nextAllowed = 0;
  let totalRequests = 0;
  let totalRetries = 0;
  let total429s = 0;
  return {
    async acquireSlot() {
      const now = Date.now();
      const wait = Math.max(0, nextAllowed - now);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      nextAllowed = Date.now() + minSpacingMs;
      totalRequests += 1;
      return { waitedMs: wait };
    },
    async register429() {
      total429s += 1;
    },
    async recordRetry() {
      totalRetries += 1;
    },
    async getMetrics(): Promise<TmsRateLimiterMetrics> {
      return {
        apiKeyHashPrefix: "sandbox-mem",
        requestCount: totalRequests,
        totalRequests,
        totalWaitMs: 0,
        total429s,
        totalRetries,
        nextAllowedAt: new Date(nextAllowed).toISOString(),
        blockedUntil: null,
      };
    },
  };
}

function nextValidIstDate(): string {
  const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
  ist.setUTCDate(ist.getUTCDate() + 1);
  if (ist.getUTCDay() === 0) ist.setUTCDate(ist.getUTCDate() + 1);
  return ist.toISOString().slice(0, 10);
}

describe("Phase 2 Live TMS Sandbox E2E", () => {
  it("executes all isolated sandbox tenant flows and verifies idempotency", async () => {
    const baseUrl = process.env.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net";
    const bootstrapClient = new TmsClient({
      baseUrl,
      apiKey: "",
      rateLimiter: memorySmoothLimiter(100),
    });

    const tenant = await bootstrapClient.createSandboxTenant("Dellivery NDR Rescue Automated E2E");
    expect(tenant.api_key).toBeTruthy();

    const client = new TmsClient({
      baseUrl,
      apiKey: tenant.api_key,
      rateLimiter: memorySmoothLimiter(250),
      maxRetries: 4,
    });

    // 1. Fetch open NDR page + closed page (verify real Zod schema)
    const openPage = await client.listNdrPage("open", 1, 50);
    expect(openPage.data.length).toBe(50);
    expect(openPage.next_page).toBe(2);
    const closedPage = await client.listNdrPage("closed", 1, 50);
    expect(Array.isArray(closedPage.data)).toBe(true);

    // 2. Pincode check (valid & invalid)
    const validPin = await client.checkPincode("400013");
    expect(validPin.valid).toBe(true);
    expect(validPin.serviceable).toBe(true);
    const invalidPin = await client.checkPincode("41102");
    expect(invalidPin.valid).toBe(false);
    expect(invalidPin.serviceable).toBe(false);

    // 3. Re-attempt on fresh isolated sandbox NDR + idempotent replay
    const n1 = await client.createSandboxNdr({
      reason_code: "CUSTOMER_NOT_REACHABLE",
      language: "en",
      customer_name: "Sandbox Reattempt",
    });
    const ndrLookup = await client.getNdrByAwb(n1.awb);
    expect(ndrLookup.data.some((x) => x.awb === n1.awb)).toBe(true);

    const date = nextValidIstDate();
    const idemKey = `e2e-reattempt-${n1.awb}`;
    const r1 = await client.scheduleReattempt(
      n1.awb,
      { date, slot: "morning", note: "e2e test" },
      idemKey,
    );
    const r2 = await client.scheduleReattempt(
      n1.awb,
      { date, slot: "morning", note: "e2e test" },
      idemKey,
    );
    expect(r1.data.status).toBe("REATTEMPT_SCHEDULED");
    expect(r2.data.status).toBe("REATTEMPT_SCHEDULED");

    const s1 = await client.getShipment(n1.awb);
    const reattemptTimelineCount = s1.timeline.filter((t) => t.event === "REATTEMPT_SCHEDULED").length;
    expect(reattemptTimelineCount).toBe(1);

    // 4. Address update on fresh NDR
    const n2 = await client.createSandboxNdr({
      reason_code: "ADDRESS_ISSUE",
      language: "en",
      customer_name: "Sandbox Address",
    });
    const addrRes = await client.updateAddress(
      n2.awb,
      { line1: "Flat 302 Test", landmark: "SBI ATM", city: "Mumbai", pincode: "400013" },
      `e2e-addr-${n2.awb}`,
    );
    expect(addrRes.data.address.landmark).toBe("SBI ATM");

    // 5. Prepaid conversion on fresh NDR
    const n3 = await client.createSandboxNdr({
      reason_code: "COD_NOT_READY",
      language: "en",
      customer_name: "Sandbox Prepaid",
    });
    const prepaidRes = await client.convertPaymentModeToPrepaid(n3.awb, `e2e-prepaid-${n3.awb}`);
    expect(prepaidRes.data.payment_mode).toBe("PREPAID_PENDING");

    // 6. RTO confirmation on fresh NDR
    const n4 = await client.createSandboxNdr({
      reason_code: "CUSTOMER_REFUSED",
      language: "en",
      customer_name: "Sandbox RTO",
    });
    const rtoRes = await client.confirmRto(
      n4.awb,
      "Customer confirmed refusal",
      `e2e-rto-${n4.awb}`,
    );
    expect(rtoRes.data.status).toBe("RTO_CONFIRMED");

    // 7. Opt-out on fresh NDR
    const n5 = await client.createSandboxNdr({
      reason_code: "CUSTOMER_NOT_REACHABLE",
      language: "en",
      customer_name: "Sandbox OptOut",
    });
    const optRes = await client.optOutShipment(n5.awb, `e2e-optout-${n5.awb}`);
    expect(optRes.data.opted_out).toBe(true);

    // 8. Register webhook callback URL (note: live inbound delivery requires public HTTPS URL)
    const wh = await client.registerWebhook("https://example.invalid/api/v1/webhooks/tms");
    expect(wh.url).toBe("https://example.invalid/api/v1/webhooks/tms");
  }, 60_000);
});
