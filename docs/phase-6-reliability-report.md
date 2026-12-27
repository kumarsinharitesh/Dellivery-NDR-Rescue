# Phase 6 Reliability & Failure Injection Report

| Scenario | Verified Mechanism | Result |
|----------|-------------------|--------|
| Lost successful TMS write response (HTTP timeout after accept) | `tests/eval.db.integration.test.ts`: `UNKNOWN` → `RECONCILING` → `GET /v1/shipments/{awb}` → `SUCCEEDED` | **PASS** (`postCount === 1`, immutable `idempotencyKey`) |
| Malformed Sarvam JSON output | Unit test + observed **live** in run `287563b1` (`attempt: 1` malformed → `attempt: 2` valid JSON) | **PASS** |
| Non-`sarvam-105b` model substitution | `SarvamClient` constructor throws `INVALID_MODEL` | **PASS** |
| Historical / hallucinated LLM date (`2023-12-25`, `2024-12-29`) | `sanitizeModelProposedDate` deterministically rejects/replaces | **PASS** (observed live!) |
| Sunday IST delivery request (Saturday `tomorrow` → Sunday) | Blocked deterministically (`SUNDAY_PROHIBITED`, 47/47 cases on Saturday-IST run) | **PASS** |
| Permanent cross-run phone opt-out | Proven live in DB test when re-running same phone returned `409 Conflict` | **PASS** |
| Fake-clock `executeIntent` validation drift | Added optional `now?: Date` on `TmsWriteService.executeIntent` (default `new Date()` in prod) | **PASS** (0 TMS write errors in 300-case eval) |
| Voice fallback & one-reminder exclusivity | `resolveReminderChannel` ensures exclusively `CHAT` OR `VOICE`, never both | **PASS** |
| Hidden eval endpoint disabled | `/api/eval/*` returns HTTP `404` when `ENABLE_EVAL_ENDPOINTS=false` | **PASS** |
| Playwright E2E server startup | `playwright.config.ts` auto-starts backend (`127.0.0.1:3001/health`) and frontend (`127.0.0.1:5173`) | **PASS** |
