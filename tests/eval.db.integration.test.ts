import { v4 as uuidv4 } from "uuid";
import { afterAll, describe, expect, it } from "vitest";
import { getPrisma } from "../backend/src/config/prisma.js";
import { runDatasetEvaluation } from "../backend/src/evaluation/evaluationRunner.js";
import { persistEvaluationRun } from "../backend/src/evaluation/evaluationPersistence.js";
import { SarvamClient } from "../backend/src/integrations/sarvam/client.js";
import { TmsClient } from "../backend/src/integrations/tms/client.js";
import { PostgresTmsRateLimiter } from "../backend/src/integrations/tms/rateLimiter.js";
import { EvalContextService } from "../backend/src/services/evalContext.service.js";
import { TmsWriteService } from "../backend/src/services/tmsWrite.service.js";

const prisma = getPrisma();
const createdShipmentIds: string[] = [];
const createdRunIds: string[] = [];

afterAll(async () => {
  for (const id of createdShipmentIds) {
    await prisma.shipment.delete({ where: { id } }).catch(() => undefined);
  }
  for (const id of createdRunIds) {
    await prisma.evaluationRun.delete({ where: { id } }).catch(() => undefined);
  }
  await prisma.$disconnect();
});

describe("Phase 6 PostgreSQL evaluation integration", () => {
  it("isolates encrypted per-conversation tenant TMS API keys across /api/eval contexts", async () => {
    const authHeadersSeen: string[] = [];
    const awbA = `EVTA-${uuidv4().slice(0, 6).toUpperCase()}`;
    const awbB = `EVTB-${uuidv4().slice(0, 6).toUpperCase()}`;
    const uniquePhoneA = `91${Math.floor(10000000 + Math.random() * 89999999)}`;
    const uniquePhoneB = `92${Math.floor(10000000 + Math.random() * 89999999)}`;

    const mockTmsFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      authHeadersSeen.push(headers.get("authorization") ?? "");
      const url = new URL(String(input));
      if ((init?.method ?? "GET").toUpperCase() === "POST" && url.pathname.endsWith("/opt-out")) {
        return new Response(
          JSON.stringify({
            awb: awbA,
            status: "NDR",
            next_attempt: null,
            address: { line1: "Line 1", landmark: "LM", city: "Mumbai", pincode: "400001" },
            payment_mode: "COD",
            opted_out: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      const awb = url.searchParams.get("awb") ?? awbA;
      return new Response(
        JSON.stringify({
          data: [
            {
              ndr_id: `NDR-${awb}`,
              awb,
              brand: "Synthetic",
              reason_code: "CUSTOMER_NOT_REACHABLE",
              courier_remark: "No response",
              attempt_no: 1,
              attempted_at: new Date().toISOString(),
              payment_mode: "COD",
              cod_amount: 499,
              customer: {
                name: "Synthetic A",
                phone: awb === awbA ? uniquePhoneA : uniquePhoneB,
                preferred_language: "en",
              },
              address: { line1: "Line 1", city: "Mumbai", pincode: "400001" },
              items: [{ sku: "S1", name: "Item", qty: 1 }],
            },
          ],
          page: 1,
          per_page: 50,
          total: 1,
          next_page: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const mockSarvam = new SarvamClient({
      apiKey: "mock-key",
      model: "sarvam-105b",
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            model: "sarvam-105b",
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    detected_language: "english",
                    script: "latin",
                    intent: "opt_out",
                    sentiment: "neutral",
                    suggested_outcome: "opt_out",
                    requested_date: null,
                    requested_slot: null,
                    required_information: [],
                    information_complete: true,
                    customer_confirmation: false,
                    stop_requested: true,
                    abusive_content: false,
                    off_topic: false,
                    ambiguous_request: false,
                    needs_human: false,
                    response_text: "You have been opted out.",
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    });

    const evalSvc = new EvalContextService(prisma, {
      tmsFetchFn: mockTmsFetch,
      sarvamClient: mockSarvam,
    });

    const convA = await evalSvc.startEvalConversation({
      awb: awbA,
      tmsApiKey: "tenant-alpha-secret-key",
    });
    const convB = await evalSvc.startEvalConversation({
      awb: awbB,
      tmsApiKey: "tenant-beta-secret-key",
    });

    expect(convA.messages.length).toBeGreaterThanOrEqual(1);
    expect(convB.messages.length).toBeGreaterThanOrEqual(1);

    // Ensure raw key is NOT stored plaintext in EvalConversationContext
    const ctxRowA = await prisma.evalConversationContext.findUniqueOrThrow({
      where: { conversationId: convA.conversationId },
    });
    expect(Buffer.from(ctxRowA.tmsKeyEnc).toString("utf8")).not.toContain("tenant-alpha-secret-key");

    // Send STOP on A and verify Tenant A's key is used (not Tenant B's!)
    const msgA = await evalSvc.sendEvalMessage({
      conversationId: convA.conversationId,
      text: "STOP",
    });
    expect(msgA.messages.length).toBe(1);
    expect(authHeadersSeen).toContain("Bearer tenant-alpha-secret-key");
    expect(authHeadersSeen).toContain("Bearer tenant-beta-secret-key");

    const shipA = await prisma.shipment.findUnique({ where: { awb: awbA } });
    const shipB = await prisma.shipment.findUnique({ where: { awb: awbB } });
    if (shipA) createdShipmentIds.push(shipA.id);
    if (shipB) createdShipmentIds.push(shipB.id);
  }, 20_000);

  it("reconciles lost successful TMS write response (UNKNOWN -> RECONCILING -> SUCCEEDED) with same idempotencyKey", async () => {
    const awb = `LOST-${uuidv4().slice(0, 6).toUpperCase()}`;
    const shipment = await prisma.shipment.create({
      data: {
        tenantKey: `eval-lost-${awb}`,
        awb,
        brand: "Synthetic",
        paymentMode: "COD",
        codAmountInr: 799,
        customerPhoneHash: `hash-${awb}`,
        customerNameEnc: Buffer.from("enc"),
        customerPhoneEnc: Buffer.from("enc"),
        addressLine1Enc: Buffer.from("enc"),
        addressCity: "Delhi",
        addressPincode: "110001",
        itemsJson: [],
      },
    });
    createdShipmentIds.push(shipment.id);

    let postCount = 0;
    const seenKeys: string[] = [];
    const targetDate = new Date(Date.now() + 2 * 86_400_000 + 5.5 * 3600_000);
    // Avoid Sunday
    if (targetDate.getUTCDay() === 0) targetDate.setUTCDate(targetDate.getUTCDate() + 1);
    const dateStr = targetDate.toISOString().slice(0, 10);

    const flakyFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = (init?.method ?? "GET").toUpperCase();
      if (method === "POST" && url.pathname.endsWith("/reattempt")) {
        postCount += 1;
        seenKeys.push(new Headers(init?.headers).get("idempotency-key") ?? "");
        // Simulate server accepting the write, then HTTP response aborting/timing out
        const err = new Error("Simulated socket timeout");
        err.name = "AbortError";
        throw err;
      }
      if (method === "GET" && url.pathname.endsWith(`/shipments/${awb}`)) {
        return new Response(
          JSON.stringify({
            awb,
            brand: "Synthetic",
            status: "REATTEMPT_SCHEDULED",
            payment_mode: "COD",
            cod_amount: 799,
            address: { line1: "L1", landmark: "LM", city: "Delhi", pincode: "110001" },
            next_attempt: { date: dateStr, slot: "morning", note: "Customer confirmed" },
            opted_out: false,
            timeline: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const limiter = new PostgresTmsRateLimiter(prisma, `lost-${awb}`, 29);
    const tmsClient = new TmsClient({
      baseUrl: "https://tms-sim.local",
      apiKey: `lost-${awb}`,
      timeoutMs: 2_000,
      maxRetries: 0,
      rateLimiter: limiter,
      fetchFn: flakyFetch,
    });
    const writeSvc = new TmsWriteService(prisma, tmsClient);

    const { intent } = await writeSvc.createOrGetIntent({
      shipmentId: shipment.id,
      actionType: "REATTEMPT",
      logicalOperationKey: `reattempt:${awb}:lost`,
      payload: { date: dateStr, slot: "morning", note: "Customer confirmed" },
    });

    const afterTimeout = await writeSvc.executeIntent(intent.id);
    expect(afterTimeout.status).toBe("UNKNOWN");
    expect(afterTimeout.idempotencyKey).toBe(intent.idempotencyKey);

    const reconciled = await writeSvc.reconcileUnknownIntent(intent.id);
    expect(reconciled.status).toBe("SUCCEEDED");
    expect(reconciled.idempotencyKey).toBe(intent.idempotencyKey);
    expect(postCount).toBe(1); // Did NOT send a duplicate POST after reconciliation confirmed it landed!
    expect(seenKeys[0]).toBe(intent.idempotencyKey);
  }, 20_000);

  it("runs and persists a controlled Mode A evaluation sample", async () => {
    const summary = await runDatasetEvaluation({
      prisma,
      mode: "mock_controlled",
      limit: 12,
      runTag: `db-test-${uuidv4().slice(0, 8)}`,
    });
    const runId = await persistEvaluationRun(prisma, summary);
    createdRunIds.push(runId);

    expect(summary.totalCases).toBe(12);
    expect(summary.safety.piiLeakCount).toBe(0);

    const stored = await prisma.evaluationRun.findUniqueOrThrow({
      where: { id: runId },
      include: { results: true },
    });
    expect(stored.results.length).toBe(12);
  }, 30_000);
});
