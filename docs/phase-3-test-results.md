# Phase 3 — Test & Verification Results

**Execution Date:** 2026-12-25 | **Model Verified:** `sarvam-105b` (`https://api.sarvam.ai/v2/chat/completions`)

---

## 1. Mocked Unit, Safety, API & Failure Tests

| Command | Result | Scope |
|---|---|---|
| `npm run typecheck` | **PASSED** (exit 0) | `backend`, `worker`, `frontend` |
| `npm run lint` | **PASSED** (exit 0) | 0 errors, 0 warnings |
| `npm test` | **PASSED** (**29/29** tests) | `backend.test.ts` (9), `worker.test.ts` (1), `tms.failure.test.ts` (10), `agent.sarvam.test.ts` (9) |
| `npm run test:tms` | **PASSED** (**10/10** tests) | Phase 2 TMS retry/backoff/429/timeout/IST rules |
| `npm run build` | **PASSED** (exit 0) | `backend`, `worker`, `frontend` |
| `npx prisma validate` | **PASSED** | 3 migrations valid & applied |

### Covered in `tests/agent.sarvam.test.ts` (mocked Sarvam HTTP):
- Exclusive `sarvam-105b` enforcement (rejects `gpt-4o`, `gemini-2.5-pro`, `sarvam-m`).
- Missing `SARVAM_API_KEY` fails honestly (`MISSING_CREDENTIALS`).
- Official V2 endpoint + `api-subscription-key` header + `response_format.type = "json_schema"`.
- Sarvam `429` retry, `TIMEOUT`, and `INVALID_OUTPUT` validation rejection.
- Language/script detection prioritizing customer text (EN, Hinglish Roman, HI Devanagari, TA Tamil).
- Intercepted Sarvam payload verified free of phone, email, AWB, pincode, and street address.
- Deterministic `STOP`, abuse, and banned discount/refund/free-delivery detection.
- Explicit mapping of all 9 gold outcomes → Prisma `OutcomeAction` → `TmsActionType`.
- Deterministic conversation state-machine transition enforcement.

## 2. Real PostgreSQL Integration Tests

| Command | Result | Scope |
|---|---|---|
| `npm run test:tms:db` | **PASSED** (**7/7** tests) | Zero regression across Phase 2 rate limiter, dedupe, pagination, idempotency, `UNKNOWN` reconciliation, opt-out, lease recovery |
| `npm run test:agent:db` | **PASSED** (**4/4** tests) | Full confirmation-gated `REATTEMPT` + `ModelUsage` + duplicate message dedupe; secure address form PII isolation + invalid/valid pincode; `STOP` bypass + human takeover pause + unconfigured `reminderDelayMinutes` guard; `UNKNOWN` TMS outcome stays `RECONCILING` |

## 3. Live Sarvam 105B Smoke Tests (Synthetic Zero-PII Messages Only)

Executed directly against `POST https://api.sarvam.ai/v2/chat/completions` using the configured `SARVAM_API_KEY` and `model: "sarvam-105b"`:

| Language | Result | Observed Output | Tokens | Latency |
|---|---|---|---|---|
| **EN** | **HTTP 200 (Pass)** | `lang=english`, `script=latin`, `outcome=reattempt`, `slot=morning`, `date=2023-12-25` *(hallucinated year — caught & rejected by backend `validateReattemptRequest()`)* | 811 | 2,989 ms |
| **Hinglish** | **HTTP 200 (Pass)** | `lang=hinglish`, `script=latin`, `outcome=no_promise` *(misclassified intent — noted for Phase 6 tuning)*, natural Roman Hinglish reply mentioning `26 December 2026` | 832 | 892 ms |
| **HI (Devanagari)** | **Flaky (1 fail, 1 pass)** | Attempt 1 failed Zod `response_text` validation (safe fail → `NEEDS_HUMAN`); Attempt 2 returned `lang=hinglish`, `script=latin`, `outcome=no_promise`, `date=2020-01-01` *(rejected by backend validator)* | 891 | 1,132 ms |
| **TA (Tamil)** | **HTTP 200 (Pass)** | `lang=tamil`, `script=tamil`, `outcome=no_promise`, `date=2024-01-01` *(rejected by backend validator)* | 852 | 876 ms |

**Key live findings (honestly reported):**
1. Sarvam V2 prompt caching works automatically (`cached_tokens: 576 / 601`).
2. `sarvam-105b` occasionally hallucinates past years in `requested_date`, occasionally drifts on `detected_language`/`suggested_outcome`, and once emitted trailing characters after JSON — **confirming why deterministic backend validators and safe `INVALID_OUTPUT` escalation are mandatory**.
3. Prompt tuning against the full 300-conversation evaluation harness is reserved for **Phase 6**.

## 4. Live TMS Write-Back Tests & Unverified Items

- **Root `.env` `TMS_API_KEY`:** Unconfigured (`HAS_TMS_KEY=false`), so live agent → TMS write-back against the root `.env` tenant key was **not** run in Phase 3 (all Phase 2 sandbox writes were verified in `tests/tms.sandbox.live.test.ts` on an isolated tenant).
- **Public HTTPS inbound webhook push:** Still unverified (requires public HTTPS domain/tunnel; sandbox does not document HMAC signatures).
- **Voice fallback calling:** Out of scope for Phase 3 (Phase 4).
- **Full 300-conversation eval harness:** Out of scope for Phase 3 (Phase 6).
- **Pricing / INR cost:** `SARVAM_INPUT_COST_PER_MTOK_INR` / `SARVAM_OUTPUT_COST_PER_MTOK_INR` are unset in `.env`; `ModelUsage.costInr` records `0` rather than inventing pricing rates until operationally supplied.
