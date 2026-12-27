# TMS Failure Handling & Distributed Rate Limiting

---

## 1. Shared Distributed Rate Limiter (`PostgresTmsRateLimiter`)

- **Upstream limit:** 30 requests/minute per API key (`429` + `Retry-After`).
- **Application limit:** Conservative **24 requests/minute** (`TMS_RATE_LIMIT_PER_MIN`, capped at `29`), smooth-spaced (`ceil(60_000 / maxPerMinute)` = **2,500ms** minimum spacing) to eliminate bursts.
- **Cross-process guarantee:** Backend and worker processes both lock the same `tms_rate_limit_buckets` row via PostgreSQL `SELECT ... FOR UPDATE` inside a short transaction, then sleep *outside* the DB transaction before re-checking.
- **Key security:** Bucket primary key is `SHA-256("tms-rl:" + apiKey)` — plaintext API keys are never stored in PostgreSQL or emitted in metrics/logs.
- **Metrics exposed (`GET /api/v1/ops/tms/metrics`):** `apiKeyHashPrefix`, `requestCount`, `totalRequests`, `totalWaitMs`, `total429s`, `totalRetries`, `nextAllowedAt`, `blockedUntil`.

## 2. Error Classification & Retry Matrix

| Condition | Classification | Behavior |
|---|---|---|
| `HTTP 429` | `RETRY_429` | Parses `Retry-After` (supports both delta-seconds and HTTP-date). Calls `rateLimiter.register429(waitMs)` so ALL processes pause. Retries up to `TMS_MAX_RETRIES`. |
| `HTTP 500 / 502 / 503 / 504` | `RETRY_5XX` | Bounded exponential backoff with random jitter (`computeJitteredBackoffMs`, base 500ms, cap 15s). **Reuses exact same `Idempotency-Key`.** |
| Non-429 `HTTP 4xx` (`400`, `404`, `422`, etc.) | `CLIENT_4XX` | **No retry.** Fails immediately and records status + error code on `TmsWriteIntent`. |
| Network timeout / abort / socket reset on **write** | `UNKNOWN_TIMEOUT` | **Never assumed failed. Never blindly retried.** Transitions intent to `UNKNOWN` and schedules reconciliation via `GET /v1/shipments/{awb}`. |
| Unreadable/truncated `HTTP 200` body on **write** | `UNKNOWN_TIMEOUT` | Classified as `UNKNOWN` so server-side mutation is verified before retrying. |
| Malformed JSON schema | `INVALID_RESPONSE` | Fails loudly with Zod issue path names; no silent fallback data. |

## 3. Pagination & Sync Failure Recovery

- Every sync scope (`initial_open`, `initial_closed`, `open_poll`, `closed_reconcile`) tracks `lastPage`, `nextPage`, `totalReported`, `status`, and `lastError` in `tms_sync_cursors`.
- Defends against repeating or non-advancing `next_page` values (`seenPages` set + `nextPage <= page` check).
- On failure mid-pagination (e.g., page 2 returns HTTP 500), `status` is persisted as `FAILED` with `nextPage: 2`; resuming (`resumeFromCursor: true`) continues from page 2 without duplicating page 1 records.

## 4. Worker Crash & Expired-Lease Recovery

- `PostgresJobQueue.claimNext()` sets `leaseExpiresAt = NOW() + 60_000ms`.
- Periodic `lease-recovery` task (every 30s) invokes `recoverExpiredLeases()`:
  - Releases expired `LOCKED` jobs back to `PENDING` if `attempts < maxAttempts`.
  - Moves exhausted jobs to `DEAD_LETTER` if `attempts >= maxAttempts`.

## 5. Opt-Out Resilience Under TMS Outage

- Local phone-hash suppression (`opt_outs`), cancellation of pending `REMINDER_CHECK` / `OUTREACH_INIT` / `VOICE_FALLBACK` jobs, and `VoiceCall` → `OPTED_OUT` all commit **synchronously first** in one PostgreSQL transaction.
- If the subsequent AWB-scoped `POST /v1/shipments/{awb}/opt-out` call fails (e.g., HTTP 500), `opt_outs.tms_sync_state` is recorded as `FAILED` / `PENDING` for retry while **local outreach remains permanently suppressed** across all future AWBs for that phone hash.
