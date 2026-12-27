# Phase 6 Security & Isolation Report

## Hidden Evaluation API (`/api/eval/*`)
- **Feature Gate:** Strictly mounted ONLY when `ENABLE_EVAL_ENDPOINTS=true`; returns HTTP `404` otherwise (verified by Supertest in `tests/eval.harness.test.ts`).
- **Exact Contracts Implemented:**
  - `POST /api/eval/conversations` `{ "awb": "...", "tms_api_key": "..." }` → `{ "conversation_id": "...", "messages": [{ "text": "..." }] }`
  - `POST /api/eval/conversations/:id/messages` `{ "text": "..." }` → `{ "messages": [{ "text": "..." }] }`
- **Per-Conversation Tenant Key Isolation:**
  - Stored in `eval_conversation_contexts.tms_key_enc` encrypted via **AES-256-GCM** (`encryptPii`). Verified raw key bytes are NOT stored plaintext in PostgreSQL.
  - Scoped by `tmsKeyFingerprint` (first 16 hex chars of SHA-256) under `tenantKey = "eval:<fingerprint>"`.
  - **NEVER** falls back to root `env.TMS_API_KEY`.
  - **ALWAYS** binds to fixed `env.TMS_BASE_URL` (prevents SSRF).
  - Rate-limited with `apiRateLimiter` and per-key `PostgresTmsRateLimiter`; privacy headers `Cache-Control: no-store` and `Referrer-Policy: no-referrer` applied.
- **Gold-Label Isolation:**
  - Strict TypeScript separation: `EvaluationCase` (replayable inputs only) vs `ExpectedOutcome` (scorer-only ground truth).
  - Automated audit (`auditLlmPayloadForLeaks`) confirmed **0 gold-label keys** and **0 raw PII fields** (phone/email/AWB/pincode) in outbound LLM requests across all 300 mock cases and 10 live Sarvam 105B cases.
- **Repository Hygiene:**
  - `data/raw/` remains gitignored and untouched.
  - No secrets printed or committed.
