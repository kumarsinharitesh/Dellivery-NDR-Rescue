# Final FDE Walkthrough (10–12 Minute Demo)

## Demonstration Flow
1. **Business Problem (1 min):** ~18% of COD shipments hit first-attempt NDR; manual Gurugram desk (40 agents) achieves ~35% contact rate; RTO costs ₹150–200 vs. target ≤ ₹10/rescue; pilot goal: RTO 31% → <24%, SLA <30 min contact, <2 hr median resolution.
2. **`CUSTOMER_NOT_REACHABLE` — English / Hinglish (1.5 min):** Show customer chat, valid IST date/slot chips (no Sundays), explicit confirmation card before `POST /v1/shipments/{awb}/reattempt`, and verified timeline entry.
3. **`ADDRESS_ISSUE` — Hindi (1 min):** Free-text address is NOT sent to Sarvam 105B; agent guides customer to secure address form → `GET /v1/pincodes/{pincode}` validation → preview & confirmation.
4. **`COD_NOT_READY` — Tamil (1 min):** Shows prepaid conversion option and honestly displays `PREPAID_PENDING` (never claims payment succeeded or fabricates a payment link).
5. **Voice Fallback — Mock Mode (1 min):** Show `/ops/voice` telecom compliance gate (TRAI 1601 flags `false`, `VOICE_PROVIDER=mock`, `recording=false`), explain one-reminder exclusivity (`CHAT` **or** `VOICE`, never both).
6. **`STOP` Opt-Out (0.5 min):** Instant deterministic bypass (zero LLM call) → permanent `phone_hash` local suppression + AWB-scoped TMS opt-out + cancels pending reminders/voice jobs.
7. **Human Takeover (1 min):** Take over from `/ops/handover` → `controlMode = HUMAN` pauses AI immediately → send manual reply → release when resolved.
8. **Operations Console (1 min):** Tour `/ops` (KPIs), `/ops/ndr` (filters/drawer/timeline), `/ops/conversations`, `/ops/analytics`, `/ops/brands` (RBAC).
9. **TMS Reliability (1 min):** Walk through `tests/eval.db.integration.test.ts` lost-write scenario (`UNKNOWN` → `RECONCILING` → `GET /v1/shipments/{awb}` → `SUCCEEDED` with immutable `idempotencyKey`, `postCount === 1`).
10. **Evaluation Results & Limitations (1.5 min):** Present 300-case controlled Mode A (`71.3%`, Macro F1 `0.7616`, `0` PII leaks, `0` banned promises, `55/55` `ADDRESS_ISSUE` safely paused in `COLLECTING_ADDRESS`) and 10-case live Sarvam 105B before/after (`40% → 70%`, `reattempt 0/3 → 3/3`, `no_promise` FP `4 → 0`, `833 ms` avg latency).

## Short Q&A Answers
1. **Why Sarvam 105B?** Strong native English/Hindi/Hinglish/Tamil support with structured JSON Schema V2 API, low latency (~833 ms avg), and single-model compliance with client requirements.
2. **How do you prevent hallucinated dates?** Deterministic `resolveRelativeIstDate`, `sanitizeModelProposedDate`, and backend `validateReattemptRequest` (Asia/Kolkata, today..+3, Sunday prohibited) — caught live `2024-12-29` hallucination automatically.
3. **How does idempotency work?** `TmsWriteIntent` persists `logicalOperationKey`, payload SHA-256 fingerprint, and immutable `idempotencyKey` *before* calling TMS; partial unique index `uq_active_reschedule_per_shipment` blocks duplicate active reschedules.
4. **How do you handle a TMS timeout?** Never assume failure; mark `UNKNOWN`, preserve `idempotencyKey`, inspect `GET /v1/shipments/{awb}` (`RECONCILING`), mark `SUCCEEDED` if landed, or retry safely with the same key.
5. **How do you prevent duplicate reminders?** Single PostgreSQL job with `dedupeKey: reminder:<conversationId>`, `reminderCount <= 1`, and unified `CustomerContactAttempt` (`CHAT` or `VOICE` exclusively).
6. **How does human takeover work?** `controlMode = HUMAN` inside an advisory-locked transaction immediately suppresses Sarvam 105B calls and cancels pending reminders.
7. **What does "rescued" actually mean?** Only TMS-confirmed terminal delivery success (`DELIVERED`), never merely a scheduled reattempt (`REATTEMPT_SCHEDULED`) or pending prepaid link (`PREPAID_PENDING`).
8. **How do you protect PII?** AES-256-GCM at rest, HMAC-SHA256 phone hashing, recursive log redaction, query stripping, free-text redaction before Sarvam, and secure encrypted address form bypassing the LLM.
9. **Why is 300-case live evaluation not complete?** Controlled pipeline ran all 300 cases; live `sarvam-105b` ran a bounded `N=10` sample to validate prompt/safety behavior without unnecessary token spend. Full 300-case live CLI (`npm run eval:dataset:live`) is ready to run whenever approved.
10. **What would you measure during week one?** Contact rate within 30 min, median resolution time, reattempt-to-delivery conversion (not just scheduled!), false RTO rate, `UNKNOWN` write reconciliation time, Sarvam latency/token cost per rescue, and STOP compliance (100%).
