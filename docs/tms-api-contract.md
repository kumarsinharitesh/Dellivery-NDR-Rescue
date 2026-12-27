# Dellivery TMS Sandbox API Contract (Verified Pre-Phase 2)

**Base URL:** `https://d2fx6o52qv8n2b.cloudfront.net`
**Auth:** `Authorization: Bearer <key>`
**Provision Tenant Key:** `POST /v1/sandbox/tenants` with body `{"name": "..."}`
**Rate Limit:** **30 requests/minute per key** → returns HTTP `429` with `Retry-After` header.
**Reliability:** Service is flaky — retry `5xx` with exponential backoff + jitter. **All writes accept `Idempotency-Key` header.**

---

## 1. Endpoints

### Reads
| Method & Path | Query / Notes | Phase 2 Usage |
|---|---|---|
| `GET /v1/ndr?status=open\|closed&page=1&per_page=50` | Paginated; stop when `next_page` is `null`. Also supports `?awb={awb}` for single lookup. | Authoritative poller (even when webhooks are enabled) + reconciliation helper |
| `GET /v1/shipments/{awb}` | Returns shipment, status, and timeline. | Reconciliation after ambiguous `UNKNOWN` write timeouts + delivery status sync |
| `GET /v1/pincodes/{pincode}` | Returns serviceability. | Mandatory check before `POST /v1/shipments/{awb}/address` |

### Writes (ALL MUST send immutable `Idempotency-Key` header)
| Method & Path | Request Body | Internal `TmsActionType` | Rules |
|---|---|---|---|
| `POST /v1/shipments/{awb}/reattempt` | `{"date":"YYYY-MM-DD","slot":"morning\|afternoon\|evening","note":"..."}` | `REATTEMPT` | `date` ∈ `[today, today+3 days]` **IST**, **never Sunday**. Enforced by DB partial unique index `uq_active_reschedule_per_shipment`. |
| `POST /v1/shipments/{awb}/address` | `{"line1":"...","landmark":"...","city":"...","pincode":"..."}` | `ADDRESS_UPDATE` | Require `house no` (`line1`), `landmark`, `city`, and valid serviceable 6-digit `pincode` verified via `GET /v1/pincodes/{pincode}`. |
| `POST /v1/shipments/{awb}/payment-mode` | `{"mode":"prepaid"}` | `PREPAID_LINK` | Maps from COD-not-ready customer confirmation. TMS sends the payment link. No discounts promised. |
| `POST /v1/shipments/{awb}/rto` | `{"reason":"..."}` | `RTO` | Requires explicit confirmation (or insistent "never ordered"). |
| `POST /v1/shipments/{awb}/opt-out` | `{}` | `OPT_OUT` | Endpoint is AWB-scoped; internally also enforce permanent **phone-hash-scoped** suppression in `opt_outs` so future AWBs for the same phone are never messaged. |

### Webhooks & Sandbox Helpers
| Method & Path | Request Body | Notes |
|---|---|---|
| `POST /v1/webhooks` | `{"url":"..."}` | Registers callback to receive `ndr.created` events. Poll anyway because webhooks drop events. |
| `POST /v1/sandbox/ndr` | `{"reason_code","language","customer_name"}` | Creates a fresh NDR for live E2E testing (never expose in prod UI). |

---

## 2. Pre-Phase-2 Alignment Checklist (vs. Phase 1 Foundation)

- [x] **Env variables:** `TMS_BASE_URL` and `TMS_API_KEY` already exist server-side in `.env.example` and `backend/src/config/env.ts` (never in frontend).
- [x] **Idempotency & anti-double-booking:** `tms_write_intents` stores immutable `idempotency_key`, `logical_operation_key`, `status` (`PENDING`/`IN_PROGRESS`/`SUCCEEDED`/`FAILED`/`UNKNOWN`/`RECONCILING`), plus partial unique index `uq_active_reschedule_per_shipment`.
- [x] **All 5 write action types map cleanly:** `REATTEMPT`, `ADDRESS_UPDATE`, `PREPAID_LINK` → `/payment-mode`, `RTO`, `OPT_OUT`.
- [x] **Phone-level + AWB-level opt-out:** `opt_outs` enforces permanent suppression by `phone_hash` internally; write-back worker will call `POST /v1/shipments/{awb}/opt-out` with `{}` and `Idempotency-Key`.
- [ ] **To update in Phase 2 (`backend/src/validators/common.validators.ts`):** Align `tmsWebhookBodySchema` with the actual `ndr.created` webhook payload once inspected on a live sandbox tenant.
- [ ] **To confirm live in Phase 2 (when creating a sandbox tenant key):**
  1. Exact response JSON shapes for `GET /v1/ndr`, `GET /v1/shipments/{awb}`, and `GET /v1/pincodes/{pincode}`.
  2. Exact `ndr.created` webhook payload shape & whether any HMAC signature header is sent.
  3. Whether `Retry-After` is delta-seconds or HTTP-date.
  4. Whether `POST /v1/shipments/{awb}/reattempt` requires `note` or treats it as optional.
  5. Whether the sandbox key suppresses/persists `opt-out` across multiple AWBs or only per-AWB.
  6. Whether `status=open` polling misses NDRs that transition to `closed` between polls (so we also poll `closed` or check by `awb` during reconciliation).
