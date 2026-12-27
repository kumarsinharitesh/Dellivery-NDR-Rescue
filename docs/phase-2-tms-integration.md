# Phase 2 — Dellivery TMS Integration Architecture & Implementation

**Status:** Complete | **Database Migration:** `20261225020000_phase2_tms_reliability` (additive; Phase 1 `20261225000000_init` untouched)

---

## 1. Module Layout

Phase 2 extends the Phase 1 foundation without replacing Prisma, the Express middleware stack, or the PostgreSQL durable job queue:

- **TMS Client Layer (`backend/src/integrations/tms/`)**
  - `schemas.ts` — Zod schemas verified against real sandbox responses (`data`, `page`, `per_page`, `total`, `next_page`, shipment, mutation snapshot, pincode, webhook).
  - `retry.ts` — `parseRetryAfterMs` (delta-seconds + HTTP-date), `classifyHttpStatus`, `computeJitteredBackoffMs`, `TmsApiError`.
  - `rateLimiter.ts` — `PostgresTmsRateLimiter` using `tms_rate_limit_buckets` (`SELECT ... FOR UPDATE`), keyed by SHA-256 hash of API key.
  - `client.ts` — Strongly typed `TmsClient` (Bearer auth, timeout via `AbortController`, correlation ID propagation, shared rate limiter).
  - `index.ts` — Singleton factory for backend services.
- **Validation & Services (`backend/src/`)**
  - `validators/reattempt.validator.ts` — Authoritative Asia/Kolkata (`IST`) rule check (`today` to `+3 days`, no Sunday, `morning`/`afternoon`/`evening`).
  - `services/timeline.service.ts` — Retry-safe `TimelineEvent` writer with optional `dedupeKey`.
  - `services/tmsIngestion.service.ts` — Deduplicated upsert of `Shipment` (AES-256-GCM encrypted PII + HMAC phone hash) and `NdrEvent`, opt-out suppression on ingest, paginated `open`/`closed` sync with `TmsSyncCursor`, targeted `?awb=` lookup, and shipment delivery-status sync.
  - `services/tmsWrite.service.ts` — Idempotent `TmsWriteIntent` engine with canonical `payloadFingerprint`, `uq_active_reschedule_per_shipment`, and `UNKNOWN` → `RECONCILING` recovery.
  - `services/optOut.service.ts` — Dual phone-hash permanent suppression + AWB-scoped TMS opt-out + cancels queued reminder/voice jobs.
  - `services/tmsWebhook.service.ts` — Durable deduplicated webhook inbox (`tms_webhook_events`) + guarded webhook registration.
  - `controllers/tms.controller.ts` & `tms.ts` — Ops TMS endpoints + shared workspace export `@dellivery/backend/tms`.
- **Worker Integration (`worker/src/`)**
  - `jobs/queue.ts` — Added `leaseExpiresAt` and `recoverExpiredLeases()` to `PostgresJobQueue`.
  - `processors/tmsProcessors.ts` — Registers `TMS_INITIAL_SYNC`, `TMS_OPEN_POLL`, `TMS_CLOSED_RECONCILE`, `TMS_WEBHOOK_PROCESS`, `TMS_WRITE_EXECUTE`, `TMS_RECONCILE_UNKNOWN`, `TMS_SHIPMENT_STATUS_SYNC`.
  - `index.ts` — Periodic scheduler for lease recovery (30s) and TMS polling/reconciliation (enabled when `TMS_API_KEY` is configured).

## 2. Verified Live TMS Endpoints

| Endpoint | Verified Response |
|---|---|
| `POST /v1/sandbox/tenants` | `201` `{ tenant_id, api_key, ndr_events }` |
| `GET /v1/ndr?status=open\|closed&page=1&per_page=50` | `200` `{ data: [...], page, per_page, total, next_page }` (`next_page: null` at end) |
| `GET /v1/ndr?awb={awb}` | `200` same paginated envelope |
| `GET /v1/shipments/{awb}` | `200` `{ awb, brand, status, payment_mode, cod_amount, address, next_attempt, opted_out, timeline: [{ at, event, detail }] }` |
| `GET /v1/pincodes/{pincode}` | `200` `{ pincode, valid, serviceable }` *(invalid pincode returns HTTP 200 with `valid: false, serviceable: false`)* |
| `POST /v1/shipments/{awb}/reattempt` | `200` unified shipment mutation snapshot (`status: "REATTEMPT_SCHEDULED"`) |
| `POST /v1/shipments/{awb}/address` | `200` unified snapshot (verified pincode pre-check enforced before write) |
| `POST /v1/shipments/{awb}/payment-mode` | `200` unified snapshot (`payment_mode: "PREPAID_PENDING"`, optional `payment_link` surfaced only if returned) |
| `POST /v1/shipments/{awb}/rto` | `200` unified snapshot (`status: "RTO_CONFIRMED"`) |
| `POST /v1/shipments/{awb}/opt-out` | `200` unified snapshot (`opted_out: true`) |
| `POST /v1/webhooks` | `200` `{ url }` |
| `POST /v1/sandbox/ndr` | `201` full NDR object |

## 3. Application Routes Added

- `POST /api/v1/webhooks/tms` and `POST /api/v1/webhooks/tms/:token` — durably stores & deduplicates `ndr.created` events before returning `202` (`200` for duplicates). *(Phase 1 route `POST /api/v1/webhooks/tms/ndr` is registered first and preserved intact.)*
- `GET /api/v1/ops/tms/metrics` — shared PostgreSQL rate-limiter metrics, sync cursors, and write-intent status counts.
- `GET /api/v1/ops/tms/writes` — recent sanitized `TmsWriteIntent` records (zero encrypted payloads or PII).
- `GET /api/v1/ops/tms/pincode/:pincode` — live pincode check through the shared rate limiter.
- `POST /api/v1/ops/tms/sync` (`ops_lead`, `admin`) — enqueues `TMS_INITIAL_SYNC` / `TMS_OPEN_POLL` / `TMS_CLOSED_RECONCILE`.
- `POST /api/v1/ops/tms/reconcile` (`ops_lead`, `admin`) — enqueues `TMS_RECONCILE_UNKNOWN` for stuck `UNKNOWN` / `RECONCILING` writes.

## 4. Security Limitations & Unverified Assumptions

1. **Webhook signing:** No HMAC/signature header is documented by the TMS sandbox contract. Mitigation: optional unguessable URL token (`TMS_WEBHOOK_TOKEN`), Zod payload validation, rate limiting (`webhookRateLimiter`), and event deduplication.
2. **Inbound live webhook delivery:** `POST /v1/webhooks` registration succeeded on the sandbox, but receiving a live pushed `ndr.created` event over the internet requires a publicly reachable HTTPS domain/tunnel (not reachable on `localhost`).
3. **Payment-link contract nuance:** The contract doc only mentions payment-mode conversion; the live sandbox response includes `payment_link`. Internal enum `PREPAID_LINK` maps strictly to `POST /v1/shipments/{awb}/payment-mode {"mode":"prepaid"}` and only reports `has_payment_link: true` when TMS actually returns one.
4. **Closed-feed sort order:** No `updated_since` parameter exists, so closed NDR reconciliation runs on a conservative periodic page budget (`maxPages: 10` per tick) via `TmsSyncCursor`.
5. **Opt-out persistence across AWBs:** Live sandbox endpoint is AWB-scoped; cross-AWB suppression is guaranteed internally via `opt_outs` keyed by `phone_hash`.
