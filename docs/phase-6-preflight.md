# Phase 6 Pre-Flight Inspection

## 1. Existing System Verified (Phases 1–5 Preserved)
- **Database migrations:** 5 migrations applied on `postgresql://localhost:5432/dellivery_ndr` (`prisma migrate status` reports *Database schema is up to date!*):
  1. `20261225000000_init` (14 models + partial unique index `uq_active_reschedule_per_shipment`)
  2. `20261225020000_phase2_tms_reliability` (`tms_rate_limit_buckets`, `tms_sync_cursors`, `tms_webhook_events`, `payload_fingerprint`, `dedupe_key`, `lease_expires_at`)
  3. `20261225030000_phase3_sarvam_agent` (`COLLECTING_ADDRESS`, `COLLECTING_SLOT`, `RECONCILING`, `script`, `summary_redacted`, `BrandConfig` tone/languages/nullable `reminder_delay_minutes`, `ModelUsage` fields)
  4. `20261225040000_phase4_voice_ai` (`VoiceCall` extensions, `logical_reminder_key`, `voice_webhook_events`)
  5. `20261225050000_phase6_evaluation` (**additive only**: `eval_conversation_contexts`, `evaluation_runs`, `evaluation_results`)
- **Existing services reused (zero duplication):**
  - TMS: `TmsClient`, `PostgresTmsRateLimiter`, `TmsWriteService`, `TmsIngestionService`, `OptOutService`, `recordTimelineEvent`
  - Agent: `ConversationOrchestrator`, `OutcomeExecutorService`, `buildSarvamMessages`, `detectLanguageFromMessage`, `resolveAuthoritativeLanguage`, `sanitizeCustomerTextForLlm`, `isImmediateStopCommand`, `isLikelyAbusive`, `containsBannedPromise`, `scheduleSingleReminderIfConfigured`, `cancelPendingReminders`, `validateReattemptRequest`, `resolveRelativeIstDate`, `sanitizeModelProposedDate`, `getQuickReplyDatesIst`
  - Voice: `ExotelVoiceProvider`, `MockVoiceProvider`, `evaluateVoiceComplianceGate`, `resolveReminderChannel`
  - Ops: `ops.service.ts`, `ndr.service.ts`, `humanTakeover.service.ts`, `sseHub`
- **Model constraint:** Strictly `sarvam-105b` (no fallback LLM), `saaras:v4`, `bulbul:v4-flash`.

## 2. Dataset Integrity Re-Verification (Read-Only, `data/raw/` Gitignored)
Original pilot files were NOT modified:

| File | Records | SHA-256 Prefix | Duplicate IDs | Missing Required |
|------|---------|----------------|---------------|------------------|
| `data/raw/ndr_events.jsonl` | 2,000 | `3840b37a3be173c8` | 0 | 0 |
| `data/raw/sample_conversations.jsonl` | 300 | `1680220df6d1a074` | 0 | 0 |

- **NDR Reason Codes (2,000):** `CUSTOMER_NOT_REACHABLE`: 757, `ADDRESS_ISSUE`: 462, `FUTURE_DELIVERY_REQUESTED`: 270, `CUSTOMER_REFUSED`: 266, `COD_NOT_READY`: 245.
- **NDR Quality:** 100% `COD`, `attempt_no` ∈ `{1: 985, 2: 1015}`, 10 brands, `preferred_language` null in 613/2,000 (`en`: 452, `hi`: 675, `ta`: 260, never `hinglish`), 0 invalid timestamps, 401 Sunday IST attempts, 0 non-10-digit phones, 0 non-6-digit pincodes, 0 invalid COD amounts.
- **Conversations (300):**
  - Languages: `en`: 94, `hinglish`: 88, `hi`: 69, `ta`: 49.
  - Reason codes: `CUSTOMER_NOT_REACHABLE`: 101, `ADDRESS_ISSUE`: 70, `FUTURE_DELIVERY_REQUESTED`: 47, `CUSTOMER_REFUSED`: 45, `COD_NOT_READY`: 37.
  - Gold actions: `reattempt`: 97, `address_update`: 55, `prepaid`: 31, `rto`: 26, `no_reply`: 21, `close_politely`: 20, `redirect`: 18, `no_promise`: 17, `opt_out`: 15.
  - Empty `customer_turns`: 21 (all `no_reply`).
  - `must_reject_pincode`: 11 five-digit strings (`"11001"`: 2, `"22601"`: 1, `"40002"`: 5, `"41102"`: 1, `"64101"`: 1, `"80001"`: 1); 44 `null`.
  - `reattempt` annotations: `day_offset` ∈ `{1: 47, 2: 50}`, `slot` ∈ `{morning: 26, afternoon: 37, evening: 34}`.
  - Conversation brands (5 of 10): `Bewakoof`, `Mamaearth`, `Plum`, `Snitch`, `boAt`.

## 3. Gold-Label & PII Isolation Architecture
- Separate TypeScript interfaces in `backend/src/evaluation/types.ts`:
  - `EvaluationCase` (ONLY fields permitted for replay: `caseId`, `reasonCode`, `language`, `city`, `brand`, `customerTurns`)
  - `ExpectedOutcome` (held exclusively by scorers AFTER replay finishes: `action`, `line1`, `landmark`, `pincode`, `mustRejectPincode`, `dayOffset`, `slot`, `expectedBehaviour`)
  - `ActualOutcome` (captured from the real `ConversationOrchestrator`)
- Neither `gold.*` nor evaluator hints ever enter prompts, summaries, metadata, or `ConversationOrchestrator`.
- Customer text is passed through `sanitizeCustomerTextForLlm()` before reaching Sarvam 105B.

## 4. Hidden Evaluation API Design
- Gated strictly behind `ENABLE_EVAL_ENDPOINTS=true` (returns HTTP 404 when disabled).
- Exact contracts:
  - `POST /api/eval/conversations` `{ awb, tms_api_key }` → `{ conversation_id, messages: [{ text }] }`
  - `POST /api/eval/conversations/:id/messages` `{ text }` → `{ messages: [{ text }] }`
- Per-conversation TMS API key encrypted at rest in `eval_conversation_contexts` (AES-256-GCM via `encryptPii`), fingerprinted via SHA-256, never logged, never mixed across tenants, never falls back to root `TMS_API_KEY`, bound to fixed `env.TMS_BASE_URL` (no SSRF override).
