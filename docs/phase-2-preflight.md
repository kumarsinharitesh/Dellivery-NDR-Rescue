# Phase 2 Pre-Flight Inspection — Dellivery TMS Integration

**Date:** 2026-12-25 | **Stage:** Step 0 Pre-Flight (Completed before Phase 2 code changes)

---

## 1. Existing Reusable Phase 1 Components

| Component | Path | Reuse Strategy in Phase 2 |
|---|---|---|
| Environment loader & Zod validator | `backend/src/config/env.ts` | Extend with optional `TMS_RATE_LIMIT_PER_MIN` (default `24`), `TMS_REQUEST_TIMEOUT_MS`, `TMS_WEBHOOK_PUBLIC_URL`, `TMS_WEBHOOK_TOKEN`. Keep root `.env` loading via `import.meta.url`. |
| Prisma client singleton | `backend/src/config/prisma.ts` | Reuse for all backend services, distributed rate limiter, ingestion, write intents, and reconciliation. |
| AES-256-GCM & HMAC hashing | `backend/src/utils/crypto.ts` | Reuse `encryptPii`, `decryptPii`, `hashPhone`, `normalizeIndianPhone`, `hashOpaqueToken` (plus API key hashing for rate-limit key). |
| PII redaction & JSON logger | `backend/src/utils/redact.ts`, `backend/src/utils/logger.ts` | Reuse across TMS client, ingestion, webhook handler, and worker processors. |
| Middleware stack | `backend/src/middleware/*` | Reuse `correlationIdMiddleware`, `piiRedactionMiddleware`, `requestLoggerMiddleware`, `webhookRateLimiter`, `validateRequest`, `requireOpsAuth`, `requireOpsRole`, `errorHandler`. |
| SSE Hub | `backend/src/events/sseHub.ts` | Publish sanitized NDR/TMS/opt-out events to ops clients. |
| Integration port boundary | `backend/src/integrations/index.ts` | Expand under `backend/src/integrations/tms/`. |
| Worker queue & scheduler | `worker/src/jobs/queue.ts`, `worker/src/processors/index.ts`, `worker/src/schedulers/index.ts` | Reuse `PostgresJobQueue`, `dedupeKey`, `FOR UPDATE SKIP LOCKED`, `computeBackoffMs`, and processor registry. Add lease-expiry recovery on existing `BackgroundJob` table. |
| Versioned API routes | `backend/src/routes/*` | Extend `webhooks.routes.ts`, `ops.routes.ts`, `ndr.routes.ts`, `shipments.routes.ts` without duplicating routes. |

## 2. Existing TMS Enums & Database Constraints

- `TmsActionType`: `REATTEMPT`, `ADDRESS_UPDATE`, `PREPAID_LINK`, `RTO`, `OPT_OUT`.
  - **Contract note:** API contract documents `POST /v1/shipments/{awb}/payment-mode {"mode":"prepaid"}` and no payment-link generation endpoint. Internal enum `PREPAID_LINK` maps strictly to payment-mode conversion; code and API responses never claim a payment link was generated.
- `TmsWriteStatus`: `PENDING`, `IN_PROGRESS`, `SUCCEEDED`, `FAILED`, `UNKNOWN`, `RECONCILING`.
- `TmsWriteIntent`: `idempotencyKey` (`@unique`), `logicalOperationKey` (`@unique`), `requestPayloadEnc`, `requestPayloadSanitized`, `responseSanitized`, `attemptCount`, `lastHttpStatus`, `lastErrorCode`, `nextRetryAt`, `succeededAt`.
- **Partial unique index (verified present in `prisma/migrations/20261225000000_init/migration.sql`):**
  `uq_active_reschedule_per_shipment` on `tms_write_intents(shipment_id)` where `action_type = 'REATTEMPT'` and `status IN ('PENDING', 'IN_PROGRESS', 'UNKNOWN', 'RECONCILING')`.
- `OptOut`: `@@unique([tenantKey, phoneHash])`, `tmsSyncState` (`PENDING`/`SYNCED`/`FAILED`).
- `TimelineEvent`: indexed by `(shipmentId, occurredAt)`, `(ndrEventId, occurredAt)`, `(eventType)`.

## 3. Gaps / Missing Implementation (To Add in Phase 2)

1. `TmsWriteIntent` lacks `payloadFingerprint` and `lastReconciledAt` columns → **additive migration** (existing `init` migration untouched).
2. `TimelineEvent` lacks optional `dedupeKey` for idempotent retry-safe event logging → **additive migration**.
3. `BackgroundJob` lacks `leaseExpiresAt` for crashed-worker lock recovery → **additive migration**.
4. Missing tables for shared PostgreSQL rate limiter (`tms_rate_limit_buckets`), pagination sync progress (`tms_sync_cursors`), and durable deduplicated webhook inbox (`tms_webhook_events`) → **additive migration**.
5. No live TMS client, distributed rate limiter, ingestion service, pagination engine, idempotent write engine, reconciliation worker, opt-out coordinator, or live webhook receiver yet.
6. `backend/src/validators/common.validators.ts` holds a placeholder `tmsWebhookBodySchema`; must be updated after inspecting real sandbox payloads.

## 4. Environment & Migration Status

- **Prisma migration status:** `1 migration found in prisma/migrations` → **`Database schema is up to date!`** on PostgreSQL database `dellivery_ndr` at `localhost:5432`.
- **Root `.env` validation:** `ENV_VALID=true` (all required secrets configured; no secret values logged).
- **`TMS_BASE_URL`:** `https://d2fx6o52qv8n2b.cloudfront.net`
- **`TMS_API_KEY`:** Not yet configured (`HAS_TMS_KEY=false`) — a single sandbox tenant should be provisioned once via `POST /v1/sandbox/tenants` and stored securely in root `.env`.
- **`PHONE_HASH_PEPPER`:** Optional blank (`HAS_PEPPER=false`); phone hashing derives a stable fallback pepper from `APP_ENCRYPTION_KEY` via domain-separated HMAC only if `PHONE_HASH_PEPPER` is unset (documented for production recommendation to set a dedicated pepper).

## 5. Outstanding API Contract Questions (To Verify Live Against Sandbox)

1. Exact JSON response envelope and field names for `GET /v1/ndr`, `GET /v1/shipments/{awb}`, `GET /v1/pincodes/{pincode}`, and `POST /v1/sandbox/ndr`.
2. Exact JSON payload shape for `ndr.created` webhooks and whether any HMAC/signature header is sent.
3. Whether `Retry-After` on HTTP 429 uses delta-seconds or HTTP-date.
4. Whether `POST /v1/shipments/{awb}/reattempt` requires `note`.
5. Sort order and total size of `status=open` vs. `status=closed` NDR pages.
6. Behavior of `Idempotency-Key` replay on identical vs. conflicting payloads.
