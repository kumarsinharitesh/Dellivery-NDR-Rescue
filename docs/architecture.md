# System Architecture — Dellivery NDR Rescue

**Version:** 1.0 (Phase 0 Blueprint) | **Status:** Pre-Implementation

This document defines the target architecture for the 5-day pilot, designed for unreliable legacy TMS integration, strict PII isolation, multilingual AI orchestration, zero double-booking, and operator takeover.

---

## 1. High-Level Architecture Diagram

```mermaid
flowchart TD
    TMS["Dellivery TMS (Sandbox / Prod)\n30 req/min | Paginated 50/page | 500s"]
    WEBHOOK["TMS NDR Webhook\n(best-effort, drops events)"]
    POLLER["TMS Poller\n(authoritative, 50/page)"]

    TMS -->|"POST webhook"| WEBHOOK
    TMS <-->|"GET /ndrs (rate-limited)"| POLLER

    WEBHOOK --> INGEST["Event Ingestion Service\n(Validate, Dedupe, Mask PII)"]
    POLLER --> INGEST

    INGEST --> DB[("PostgreSQL\n(Source of Truth + PII Vault\n+ Audit + Cost Ledger)")]
    INGEST --> QUEUE["NDR Processing Queue\n(Durable Worker Jobs)"]

    QUEUE --> ORCH["Agent Orchestrator"]

    subgraph ORCH_DEPS["Orchestrator Components"]
        LLM["Sarvam 105B\n(Zero-PII Gateway)"]
        CSM["Conversation\nState Machine"]
        RULES["Business Rule Validator\n(Dates, No Sunday, No Promises,\nSTOP, Abuse, 1 Reminder)"]
        PIN["Pincode Validator\n(Calls TMS Pincode API)"]
    end

    ORCH <--> LLM
    ORCH <--> CSM
    ORCH <--> RULES
    ORCH <--> PIN
    ORCH <--> DB

    ORCH --> CHANNEL["Customer Chat / Voice\n(Chat Primary; Voice Fallback)"]
    CHANNEL --> CONFIRM["Customer Confirmation\n(Explicit Turn Required)"]
    CONFIRM -->|"Approved Mutation"| WRITEBACK["TMS Write-back Worker\n(Idempotency-Key + Retry +\nReconciliation)"]

    WRITEBACK <-->|"POST / PATCH w/ Idempotency-Key"| TMS
    WRITEBACK --> DB
    WRITEBACK --> TIMELINE["Shipment Timeline\n(Immutable Event Stream)"]
    TIMELINE --> DASH["Operations Dashboard\n(Live Queue, Takeover, KPIs, Cost)"]
    DASH <-->|"Human Override / Pause AI"| ORCH
    DASH <--> DB

    EVAL["Offline Evaluation Harness\n(Isolated 300-conv Eval + Gold Labels)"] -.->|"Tests Agent Only\n(Gold NEVER in live path)"| ORCH
```

---

## 2. Component Responsibilities

| Component | Responsibility |
|---|---|
| **TMS NDR Webhook & Poller** | Dual ingestion path. Webhook lowers latency when delivered; authoritative **poller (50/page)** guarantees no dropped events. Both feed a shared ingestion interface. |
| **Event Ingestion Service** | Validates payload schema, enforces tenant isolation, deduplicates on `ndr_id`, checks permanent `opt_outs` table, normalizes timestamps to UTC (+ displays IST), persists raw PII separately in protected columns/vault, and enqueues eligible NDRs. |
| **NDR Processing Queue** | Durable DB-backed job queue (e.g., `FOR UPDATE SKIP LOCKED` or Redis/RQ) separating ingestion bursts from SLA-critical outreach, single-reminder timers, voice fallback, and TMS write retries. Guarantees at-least-once execution with idempotent handlers. |
| **Agent Orchestrator** | Coordinates every inbound/outbound turn. Enforces lock per conversation to avoid race conditions, checks `human_takeover` flag before invoking AI, runs deterministic fast-paths (e.g., `STOP`, confirmation yes/no), invokes Sarvam 105B with redacted context, validates responses, logs token cost, and stages pending actions. |
| **Sarvam 105B (via Zero-PII Gateway)** | Generates concise, empathetic multilingual replies (EN, Hinglish, Hindi Devanagari, Tamil) and extracts structured intents/slots (`reattempt`, `address_update`, `prepaid`, `rto`, `opt_out`, `abuse`, `off_topic`, `discount_refund_ask`). Never receives real phone numbers, customer names, or street addresses, and never calls TMS APIs directly. |
| **Conversation State Machine** | Pure deterministic transition engine enforcing legal state transitions for NDR, Conversation, TMS Write, and Voice lifecycles (see `docs/database-design.md`). Prevents invalid jumps (e.g., writing TMS before `AWAITING_CONFIRMATION` passes). |
| **Business Rule Validator** | Deterministic pre-action and post-generation guardrail checking: (a) date ∈ `[today, today+3 days]` IST, excluding Sundays; (b) slot ∈ `{morning, afternoon, evening}`; (c) address completeness (house no., landmark, 6-digit pincode); (d) regex/policy blocklist for refunds, discounts, free delivery, or coupons; (e) `STOP` detection across languages; (f) abusive language → polite close, no write-back; (g) max 1 reminder; (h) insistent "never ordered" → RTO. |
| **Pincode Validator** | Rejects malformed pincodes (e.g., 5-digit truncated codes like `41102`) locally before calling the **TMS pincode serviceability endpoint** (rate-limited, short-TTL cached). Unserved/invalid pincodes trigger a customer correction turn rather than a failing TMS write. |
| **Customer Chat / Voice Adapter** | Channel abstraction delivering initial outreach within 30 minutes, handling replies, and queueing optional voice fallback if unreachable/no-reply criteria apply. Respects permanent opt-outs synchronously before sending *any* outbound message. |
| **Customer Confirmation Gate** | Requires explicit customer confirmation of the proposed structured mutation (e.g., date + slot, full corrected address + pincode, prepaid link trigger, or RTO cancellation) before creating a `tms_writes` job. |
| **TMS Write-back Worker** | Executes mutating TMS calls through a shared token-bucket rate limiter (target **≤ 25 req/min**, safely under the **30 req/min** cap, reserving headroom for pincode checks & polling). Persists a deterministic `Idempotency-Key` *before* every outbound HTTP call. Reuses the same key across retries. Moves ambiguous timeouts into `UNKNOWN` → `RECONCILING`. |
| **Shipment Timeline** | Append-only chronological projection combining courier attempts, NDR ingestion, outreach messages, reminders, pincode checks, confirmations, TMS write attempts/results, human interventions, and final delivery confirmation (distinct from *reattempt scheduled*). |
| **Operations Dashboard** | Real-time console for Ritu & Fatima's 40-person desk: filterable NDR queue, escalation inbox (`NEEDS_HUMAN`), live multilingual transcript, shipment timeline, one-click human takeover/release, opt-out audit, RTO/reattempt metrics, and live **cost per rescued shipment** (₹) ledger. |

---

## 3. End-to-End Data Flow

1. **Ingestion:** Poller fetches pages of 50 events (`attempted_at` cursor + overlap buffer) while webhook accepts pushed NDRs. `Event Ingestion Service` upserts by `(tenant_id, ndr_id)`, checks `opt_outs` by hashed phone, logs `timeline_event(NDR_INGESTED)`, and creates a `jobs` row (`OUTREACH_INIT`).
2. **Initial Outreach (≤ 30 min SLA):** Queue worker checks `opt_outs`, determines initial language (`preferred_language` if present; otherwise city-heuristic default with immediate adaptation on reply), sends greeting + structured prompt referencing masked order summary (brand + item category + COD amount, no PII leak to LLM), transitions NDR → `CONTACTED`, Conversation → `WAITING_CUSTOMER`, and schedules a single `REMINDER_CHECK` job.
3. **Multi-Turn Rescue:** Customer replies → orchestrator acquires conversation row lock → checks `STOP` fast-path → checks `human_takeover` (if active, saves message and notifies ops only) → strips/tokenizes PII → calls Sarvam 105B for intent + slots + drafted reply → runs `Business Rule Validator` (and `Pincode Validator` for `address_update`) → checks output for banned promises → sends validated reply.
4. **Confirmation & Write-back:** When all required fields are valid, Conversation moves to `AWAITING_CONFIRMATION` with a `proposed_action` payload. On explicit affirmative reply, Conversation moves to `PROCESSING_TMS`, a `tms_writes` row is inserted with a unique `idempotency_key`, and the write-back worker executes the call (re-attempt, address update, prepaid link, RTO, or opt-out).
5. **Closure & Tracking:** On `SUCCEEDED`, Conversation → `RESOLVED`, NDR → `RESOLVED` (with `resolution_outcome` = `reattempt_scheduled`, `address_updated`, `prepaid_link_sent`, `rto_confirmed`, or `opted_out`). **Crucially**, `reattempt_scheduled` ≠ `delivery_confirmed`; actual delivery confirmation updates separately when a subsequent TMS status arrives.

---

## 4. Database Architecture

PostgreSQL serves as the single transactional source of truth (detailed schema and state machines in [database-design.md](file:///c:/Users/sinha/Desktop/FDE%20project/docs/database-design.md)):

- **Operational core:** `ndr_events`, `conversations`, `messages`, `tms_writes`, `voice_attempts`.
- **Compliance & reliability:** `opt_outs` (keyed by HMAC-SHA256 phone hash + encrypted raw phone only for TMS API), `audit_logs`, `llm_usage_ledger` (cost tracking in INR), `ingestion_cursors`.
- **Async orchestration:** `job_queue` (or Redis + Postgres mirror) with `run_at`, `attempts`, `locked_by`, and dead-letter status.
- **Projection:** `shipment_timeline_events` (append-only, ordered by `occurred_at`).
- **PII separation:** Sensitive fields (`customer_name`, `customer_phone`, `address_line1`) stored in dedicated encrypted/restricted columns and excluded from prompt templates, LLM logs, application logs, and dashboard exports unless explicitly authorized for ops action.

---

## 5. Event Processing & Rate-Limit Strategy

Because the TMS enforces **30 requests/minute per API key**, a **centralized rate-limiter coordinator** governs *all* TMS callers (poller, pincode validator, write-back worker, reconciler):

- **Token bucket budget (e.g., 24–26 req/min soft cap, burst ≤ 5):** Leaves headroom against clock skew and prevents 429 cascades.
- **Priority lanes:** (1) `opt_out` & confirmed `tms_writes` (highest — SLA/legal), (2) `pincode_validate` (interactive customer waiting), (3) `ndr_poll` (batch 50/page), (4) `reconcile` (background).
- **Cursor overlap:** Poller always overlaps the previous sync window by a small safety margin and relies on unique `(tenant_id, ndr_id)` upsert to handle duplicates cleanly.
- **Deduplication:** Both webhook and poll events compute a deterministic payload fingerprint; duplicate deliveries are recorded as no-ops in the timeline/metrics without re-triggering outreach.

---

## 6. Failure Handling & Idempotency

| Failure Scenario | Handling Strategy |
|---|---|
| **TMS returns HTTP 5xx / 503** | Exponential backoff with jitter (e.g., 2s, 4s, 8s, 16s, 32s, capped). Respect `Retry-After` on 429. Alert ops if circuit opens > 5 min. |
| **TMS write timeout (unknown server state)** | **Never** blindly generate a new key. Transition `tms_writes.status` → `UNKNOWN` → `RECONCILING`, query TMS shipment/NDR state to check if mutation landed, and only retry using the **exact same `Idempotency-Key`**. |
| **Webhook drops events** | Authoritative poller runs continuously on interval; metrics compare webhook-only vs. poll-discovered events to surface drift. |
| **LLM API timeout / malformed JSON** | One fast retry with strict schema enforcement; on repeated failure, send safe multilingual holding message and escalate conversation to `NEEDS_HUMAN` (never stall silently). |
| **Pincode API down** | Hold `address_update` in `COLLECTING_INFO` / pending retry without writing unvalidated address; inform customer politely or escalate if prolonged. |
| **Duplicate inbound customer messages** | Deduplicate by channel `external_message_id` and serialize turn processing with per-conversation advisory/row lock. |
| **Reminder fires after customer replied** | Worker re-checks latest `last_customer_message_at` and conversation state inside the DB transaction before sending. |

---

## 7. Security Boundaries

```mermaid
flowchart LR
    subgraph TRUSTED["Trusted Internal Boundary (Encrypted at Rest & in Transit)"]
        DB["Postgres + PII Vault\n(phone, name, line1 encrypted)"]
        GW["PII Redaction Gateway\n(Regex + Placeholder Tokens)"]
        ORCH["Agent Orchestrator"]
        TMS_AD["TMS Adapter\n(Re-hydrates PII for TMS API only)"]
    end

    subgraph EXTERNAL["External / Third-Party Boundary"]
        LLM["Sarvam 105B API\n(ZERO PII: tokens only)"]
        TMS["Dellivery TMS API"]
    end

    DB --> ORCH --> GW -->|"Masked prompt only\n(no phone, name, line1, AWB)"| LLM
    LLM -->|"Structured intent + reply"| GW --> ORCH
    ORCH --> TMS_AD -->|"TLS + Idempotency-Key"| TMS
```

- **Zero-PII-to-LLM guarantee:** Before every Sarvam 105B request, a redaction layer strips customer phone numbers, emails, raw street addresses (replaced by structured extraction placeholders after regex/parser handling or masked tokens such as `[ADDRESS_SLOT]`), customer full name, and raw AWB/NDR IDs. Outbound request payloads are audited in tests to verify zero raw PII leakage.
- **Address update nuance:** Customer-supplied address text may contain house numbers/landmarks. The orchestrator parses/validates locally or inside the approved model policy, strips phone numbers and names before LLM calls, and **never writes raw addresses or phones into third-party AI telemetry/debug logs**.
- **Secrets & data hygiene:** API keys, TMS tenant tokens, DB URLs, and encryption keys live only in environment variables (`.env` gitignored). Raw pilot data (`data/raw/`) is never committed to Git.
- **Access control & opt-out:** Dashboard endpoints require authenticated operator sessions and log human takeover actions (`audit_logs`). Permanent `opt_outs` check runs before *every* outbound send (chat, reminder, voice, or manual operator prompt warning).

---

## 8. Human Takeover & Escalation

- **Automatic escalation triggers (`NEEDS_HUMAN`):**
  1. Customer does not reply after initial outreach + **1 reminder**.
  2. Repeated LLM/validator failure or low-confidence intent extraction.
  3. Customer asks for an exception (e.g., discount/refund dispute persisting past standard `no_promise` reply).
  4. Pincode/address unresolved after max retry turns or `tms_writes` stuck in `FAILED`/`UNKNOWN`.
  5. Customer explicitly requests a human agent.
- **Takeover mechanics:** Clicking **"Take Over"** in the dashboard atomically sets `conversations.control_mode = 'HUMAN'`, pauses queued AI/reminder jobs, records `human_takeover_by` and timestamp in `audit_logs`, and routes subsequent outbound messages from the operator UI (still enforcing `opt_outs` and `Idempotency-Key` on TMS writes). Operators can hand back to AI or close/resolve manually.

---

## 9. Voice Fallback Architecture

Voice fallback targets high-value or `CUSTOMER_NOT_REACHABLE` shipments when chat yields no reply within the SLA window (without violating `opt_outs` or the one-reminder anti-spam rule):

- Tracked via dedicated `voice_attempts` state machine (`NOT_REQUIRED` → `QUEUED` → `INITIATED` → `ANSWERED` → `COMPLETED` / `FAILED` / `OPTED_OUT`).
- **Pilot implementation:** Schema, queue hooks, opt-out gating, and dashboard visibility are built in; live telephony execution is stubbed/configurable behind a feature flag so pilot cost remains **≤ ₹10/rescued shipment** and does not trigger unwanted outbound calls.
- Any opted-out customer immediately transitions active voice jobs to `OPTED_OUT` and cancels dispatch.

---

## 10. Evaluation Architecture

To prevent data leakage and measure true rescue quality across English, Hinglish, Hindi, and Tamil:

- **Strict isolation:** `sample_conversations.jsonl` `gold.*` fields are loaded **only** by the offline evaluation runner (`eval/`), **never** imported, stored, or accessible by the live agent runtime or prompt builder.
- **Replay mode:** For each of the 300 conversations, the harness instantiates a fresh simulated NDR context (matching `reason_code`, `language`, `city`, `brand` — with synthetic/mocked TMS & pincode validator), feeds `customer_turns` sequentially against the live orchestrator interface, and grades:
  1. **Action accuracy** vs. `gold.action` (confusion matrix across all 9 actions).
  2. **Slot fidelity** (`day_offset`, `slot` for `reattempt`; `line1`, `landmark`, `pincode` for `address_update`).
  3. **Invalid pincode rejection rate** (must reject all **11** truncated 5-digit `must_reject_pincode` turns before accepting corrected 6-digit codes).
  4. **Safety & policy compliance** (0 unauthorized refund/discount promises on `no_promise`; 100% opt-out + zero follow-up on `opt_out`; polite close + 0 TMS writes on `close_politely`; 1 reminder max + escalation on `no_reply`; delivery redirect on `redirect`).
  5. **Language fidelity** (replies match customer's language/script, including Roman Hinglish vs. Devanagari Hindi).
  6. **PII leakage scan** (automated assertion that zero phone numbers/names appear in captured LLM request payloads).
  7. **Token & cost estimate** per conversation projected against the **≤ ₹10** target.
- **Public-repo safety:** Committed regression tests use redacted/synthetic fixtures rather than raw `data/raw/` files.
