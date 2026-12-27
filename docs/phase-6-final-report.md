# Phase 6 Final Report — Evaluation Harness, Hidden Eval API & Reliability

## What Was Delivered
1. **Playwright E2E Server Fix (`playwright.config.ts`):**
   - Configured `webServer` array auto-starting backend (`npm run dev:backend` → `http://127.0.0.1:3001/health`) and frontend (`npm --workspace=frontend run dev -- --host 127.0.0.1 --port 5173`), preserving `baseURL` and `reuseExistingServer: !process.env.CI`.
   - Installed Chromium and ran `npm run test:e2e`: all 3 new real-browser flows in `tests/e2e/phase5-app.spec.ts` passed (`/` landing + invalid token, real Ops JWT login + all 7 ops pages, responsive 360px/768px/1280px). Pre-Phase-5 `tests/e2e/shells.spec.ts` was left untouched and honestly reported as failing because Phase 5 introduced mandatory Ops sign-in on `/ops`.
2. **Additive Database Migration (`20261225050000_phase6_evaluation`):**
   - Added `eval_conversation_contexts`, `evaluation_runs`, `evaluation_results` with zero changes to Phase 1–4 migrations or existing constraints.
3. **Hidden Evaluation API Endpoints (`/api/eval/*`, gated behind `ENABLE_EVAL_ENDPOINTS=true`):**
   - `POST /api/eval/conversations` `{ awb, tms_api_key }` → `{ conversation_id, messages: [{ text }] }`
   - `POST /api/eval/conversations/:id/messages` `{ text }` → `{ messages: [{ text }] }`
   - AES-256-GCM encrypted per-conversation tenant TMS API keys, SHA-256 fingerprint tenant scoping, fixed `env.TMS_BASE_URL` (no SSRF), zero fallback to root `TMS_API_KEY`, returns HTTP `404` when disabled.
4. **Modular Evaluation Framework (`backend/src/evaluation/`):**
   - `types.ts`, `datasetLoader.ts`, `datasetValidator.ts`, `piiSanitizer.ts`, `outcomeMapper.ts`, `outcomeScorer.ts`, `languageScorer.ts`, `extractionScorer.ts`, `safetyScorer.ts`, `tmsTestAdapter.ts`, `conversationReplayer.ts`, `evaluationRunner.ts`, `evaluationPersistence.ts`, `reportGenerator.ts`, `regressionRunner.ts`, `cli.ts`.
   - Package scripts: `eval:dataset:validate`, `eval:dataset:mock`, `eval:dataset:live`, `eval:report`, `eval:regression`, `test:eval`, `test:eval:db`.
5. **High-Impact Bugs Caught & Fixed by Real Evaluation:**
   - **Hinglish & clause-scoped banned-promise guard (`conversationSafety.service.ts`):** Eliminated false-positive flags on safe refusals (*"cannot promise …"*, *"promise nahi kar sakta"*) while still catching mixed promises (*"cannot promise X, but will give Y"*). `bannedPromiseCount` dropped **7 → 0** (300-case mock) and **1 → 0** (live Sarvam 105B).
   - **Live `sarvam-105b` `no_promise` enum over-trigger (`promptBuilder.service.ts`):** Diagnosed live that `sarvam-105b` treated `suggested_outcome='no_promise'` as *"this reply contains no promise"*. Clarifying the enum rule raised live accuracy **`40.0% → 70.0%`**, `reattempt` **`0/3 → 3/3 (100%)`**, and crushed `no_promise` FPs **`4 → 0`** (with `0` PII leaks, `100%` language/script accuracy, `833 ms` avg latency).
   - **Fake-clock `executeIntent` date validation (`tmsWrite.service.ts`, `outcomeExecutor.service.ts`):** Threaded optional `now?: Date` (defaults to `new Date()` in production) so deterministic fake-clock evaluations pass reattempt validation cleanly (**0** TMS write errors across 300 cases).

## Phase 6 Documentation Index
- [phase-6-preflight.md](file:///c:/Users/sinha/Desktop/FDE%20project/docs/phase-6-preflight.md)
- [phase-6-dataset-report.md](file:///c:/Users/sinha/Desktop/FDE%20project/docs/phase-6-dataset-report.md)
- [phase-6-outcome-accuracy.md](file:///c:/Users/sinha/Desktop/FDE%20project/docs/phase-6-outcome-accuracy.md)
- [phase-6-language-report.md](file:///c:/Users/sinha/Desktop/FDE%20project/docs/phase-6-language-report.md)
- [phase-6-safety-report.md](file:///c:/Users/sinha/Desktop/FDE%20project/docs/phase-6-safety-report.md)
- [phase-6-reliability-report.md](file:///c:/Users/sinha/Desktop/FDE%20project/docs/phase-6-reliability-report.md)
- [phase-6-security-report.md](file:///c:/Users/sinha/Desktop/FDE%20project/docs/phase-6-security-report.md)
- [phase-6-cost-report.md](file:///c:/Users/sinha/Desktop/FDE%20project/docs/phase-6-cost-report.md)
- [phase-6-test-results.md](file:///c:/Users/sinha/Desktop/FDE%20project/docs/phase-6-test-results.md)

## Known Limitations (Unchanged / Transparent)
- Full 300-case **live** `sarvam-105b` evaluation was not run (only `N=10` live sample + full `N=300` controlled mock pipeline run).
- `ADDRESS_ISSUE` pauses at `COLLECTING_ADDRESS` awaiting the secure web address form; `ConversationOutcome` is intentionally unset until pincode verification completes.
- `SARVAM_INPUT_COST_PER_MTOK_INR` / `SARVAM_OUTPUT_COST_PER_MTOK_INR` are unset; INR cost is reported as *Cost unavailable*.
- Pre-Phase-5 `tests/e2e/shells.spec.ts` asserts unauthenticated `/ops` text; update or retire only on explicit instruction.
- Live Exotel voice calls and TRAI 1601 compliance remain disabled (`VOICE_PROVIDER=mock`).

**Stopped cleanly before Phase 7 — waiting for your next instruction.**
