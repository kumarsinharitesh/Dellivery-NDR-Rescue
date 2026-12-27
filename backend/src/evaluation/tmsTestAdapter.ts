/**
 * Controlled simulated TMS fetch adapter for Mode A dataset evaluations.
 *
 * IMPORTANT:
 * - Always clearly tagged `simulated: true` — NEVER reported as a live TMS write.
 * - Enforces realistic pincode validation (rejects 5-digit or non-6-digit codes).
 * - Tracks every simulated write so evaluators can inspect exact triggered mutations.
 */
export interface SimulatedTmsRecord {
  method: string;
  path: string;
  body: unknown;
  idempotencyKey: string | null;
}

export class ControlledTmsTestAdapter {
  public readonly simulated = true as const;
  public readonly calls: SimulatedTmsRecord[] = [];
  private readonly shipments = new Map<
    string,
    { status: string; payment_mode: string; opted_out: boolean; next_attempt: unknown; address: Record<string, string> }
  >();

  seedShipment(awb: string, city = "Mumbai", pincode = "400001") {
    this.shipments.set(awb, {
      status: "NDR",
      payment_mode: "COD",
      opted_out: false,
      next_attempt: null,
      address: { line1: "Synthetic Line 1", landmark: "Synthetic Landmark", city, pincode },
    });
  }

  get fetchFn(): typeof fetch {
    return async (input, init) => {
      const url = new URL(String(input));
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      const idempotencyKey = headers.get("idempotency-key");
      const rawBody = init?.body ? JSON.parse(String(init.body)) : null;

      this.calls.push({ method, path: url.pathname, body: rawBody, idempotencyKey });

      // GET /v1/pincodes/{pincode}
      const pinMatch = url.pathname.match(/^\/v1\/pincodes\/([^/]+)$/);
      if (method === "GET" && pinMatch?.[1]) {
        const pin = decodeURIComponent(pinMatch[1]);
        const valid = /^\d{6}$/.test(pin);
        return jsonResponse({ pincode: pin, valid, serviceable: valid && !pin.startsWith("9") });
      }

      // GET /v1/shipments/{awb}
      const shipGet = url.pathname.match(/^\/v1\/shipments\/([^/]+)$/);
      if (method === "GET" && shipGet?.[1]) {
        const awb = decodeURIComponent(shipGet[1]);
        const s = this.shipments.get(awb) ?? {
          status: "NDR",
          payment_mode: "COD",
          opted_out: false,
          next_attempt: null,
          address: { line1: "Synthetic Line 1", landmark: "Synthetic Landmark", city: "Mumbai", pincode: "400001" },
        };
        return jsonResponse({
          awb,
          brand: "Synthetic",
          status: s.status,
          payment_mode: s.payment_mode,
          cod_amount: 999,
          address: s.address,
          next_attempt: s.next_attempt,
          opted_out: s.opted_out,
          timeline: [],
        });
      }

      // POST /v1/shipments/{awb}/{action}
      const writeMatch = url.pathname.match(/^\/v1\/shipments\/([^/]+)\/(reattempt|address|payment-mode|rto|opt-out)$/);
      if (method === "POST" && writeMatch?.[1] && writeMatch[2]) {
        const awb = decodeURIComponent(writeMatch[1]);
        const action = writeMatch[2];
        const s = this.shipments.get(awb) ?? {
          status: "NDR",
          payment_mode: "COD",
          opted_out: false,
          next_attempt: null,
          address: { line1: "Synthetic Line 1", landmark: "Synthetic Landmark", city: "Mumbai", pincode: "400001" },
        };
        if (action === "reattempt") {
          s.status = "REATTEMPT_SCHEDULED";
          s.next_attempt = rawBody;
        } else if (action === "address") {
          s.address = rawBody as Record<string, string>;
        } else if (action === "payment-mode") {
          s.payment_mode = "PREPAID_PENDING";
        } else if (action === "rto") {
          s.status = "RTO_CONFIRMED";
        } else if (action === "opt-out") {
          s.opted_out = true;
        }
        this.shipments.set(awb, s);
        return jsonResponse({
          awb,
          status: s.status,
          next_attempt: s.next_attempt,
          address: s.address,
          payment_mode: s.payment_mode,
          payment_link: action === "payment-mode" ? null : undefined,
          opted_out: s.opted_out,
        });
      }

      return jsonResponse({ error: "Not found in ControlledTmsTestAdapter" }, 404);
    };
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
