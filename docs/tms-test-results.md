# Phase 2 TMS Test Results

**Execution Date:** 2026-12-25 | **Environment:** Windows, Node.js v22.17.1, PostgreSQL 15 (`dellivery_ndr`), Live Sandbox (`https://d2fx6o52qv8n2b.cloudfront.net`)

---

## 1. Automated Verification Summary

| Command | Result | Details |
|---|---|---|
| `npm run typecheck` | **PASSED** (exit 0) | `backend`, `worker`, `frontend` |
| `npm run lint` | **PASSED** (exit 0) | 0 errors, 0 warnings |
| `npm test` | **PASSED** (exit 0) | **20 / 20 tests** across `tests/backend.test.ts` (9), `tests/worker.test.ts` (1), `tests/tms.failure.test.ts` (10) |
| `npm run test:tms:db` | **PASSED** (exit 0) | **7 / 7 PostgreSQL integration tests** in `tests/tms.db.integration.test.ts` (6.92s) |
| `npm run test:tms:sandbox` | **PASSED** (exit 0) | **1 / 1 live sandbox E2E suite** in `tests/tms.sandbox.live.test.ts` (11.88s) |
| `npm run build` | **PASSED** (exit 0) | `backend`, `worker`, `frontend` production build (5.75s) |
| `npx prisma validate` | **PASSED** (exit 0) | Schema valid; root `.env` loaded automatically |
| `npx prisma migrate deploy` | **PASSED** | Applied `20261225020000_phase2_tms_reliability` cleanly |

---

## 2. Failure & Business-Rule Tests (`npm run test:tms`)

- `Retry-After` delta-seconds parsing (`"7"` → `7000ms`) — **PASS**
- `Retry-After` HTTP-date parsing (future & past dates) — **PASS**
- HTTP `429` with delta-seconds triggers `register429` & retries — **PASS**
- HTTP `429` with HTTP-date triggers `register429` & retries — **PASS**
- HTTP `500` + `503` retry with bounded backoff preserving `Idempotency-Key` — **PASS**
- Non-429 `4xx` (`400`) does NOT retry — **PASS**
- Timed-out write classified as `UNKNOWN_TIMEOUT` (no blind retry) — **PASS**
- Unreadable/truncated `200` write response classified as `UNKNOWN_TIMEOUT` — **PASS**
- API key hashing never stores plaintext API key — **PASS**
- `Asia/Kolkata` re-attempt rules (allows Fri/Sat/Mon, blocks past, >+3 days, **Sunday**, invalid slot, empty note) — **PASS**
- Canonical payload fingerprint determinism & mismatch detection — **PASS**

## 3. Real PostgreSQL Integration Tests (`npm run test:tms:db`)

- Shared PostgreSQL rate limiter spacing, `429` block tracking, hashed key prefix — **PASS**
- Duplicate webhook + duplicate polling result yield exactly 1 `NdrEvent` & 1 `TimelineEvent` — **PASS**
- Pagination failure on page 2 persists `FAILED` cursor (`nextPage: 2`) and resumes cleanly — **PASS**
- Duplicate logical operation reuses `idempotencyKey`; payload mismatch throws `ConflictError`; second concurrent `REATTEMPT` blocked by `uq_active_reschedule_per_shipment` — **PASS**
- Lost write response (`UNKNOWN` → `RECONCILING` → `SUCCEEDED`) confirms remote mutation and preserves original `idempotencyKey` — **PASS**
- Opt-out with queued `REMINDER_CHECK` + `VOICE_FALLBACK` cancels both, retains permanent local suppression despite HTTP `500` from TMS, and suppresses subsequent NDR for the same phone — **PASS**
- Expired worker lease recovered cleanly (`LOCKED` → `PENDING`) — **PASS**

## 4. Live TMS Sandbox E2E (`npm run test:tms:sandbox`)

Executed against a fresh isolated tenant created via `POST /v1/sandbox/tenants` (zero modifications to seeded 2,000 events):

- Create tenant (`POST /v1/sandbox/tenants`) — **PASS** (`201`)
- Fetch open NDR page (`per_page=50`, `next_page: 2`) & closed NDR page — **PASS** (`200`)
- Valid pincode (`400013` → `valid: true, serviceable: true`) & invalid pincode (`41102` → `valid: false, serviceable: false`) — **PASS** (`200`)
- Create fresh NDRs via `POST /v1/sandbox/ndr` & targeted lookup `GET /v1/ndr?awb=` — **PASS** (`201`/`200`)
- Schedule re-attempt + idempotent replay → `REATTEMPT_SCHEDULED` with **1** timeline entry — **PASS** (`200`)
- Update address with landmark & valid pincode — **PASS** (`200`)
- Convert payment mode to prepaid → `payment_mode: "PREPAID_PENDING"` — **PASS** (`200`)
- Confirm RTO → `status: "RTO_CONFIRMED"` — **PASS** (`200`)
- Opt out shipment → `opted_out: true` — **PASS** (`200`)
- Register webhook (`POST /v1/webhooks` with placeholder `https://example.invalid/...`) — **PASS** (`200`)

## 5. Honest Limitations (Not Claimed as Verified)

- **Inbound live `ndr.created` webhook delivery** from CloudFront to our local machine was **not** tested over the public internet because localhost has no public HTTPS URL configured; durable webhook ingestion and deduplication *were* verified via automated PostgreSQL tests.
- **`TMS_API_KEY` in root `.env`:** Not modified automatically so the user retains control over which sandbox tenant key is stored in `.env`.
- **Two-process simultaneous contention test:** Single-DB row-locking (`SELECT ... FOR UPDATE`) was verified in `tests/tms.db.integration.test.ts`; multi-OS-process soak benchmarking under live 429s is recommended before production.
