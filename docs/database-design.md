# Database Design & State Machines — Dellivery NDR Rescue

**Engine:** PostgreSQL 15+ | **Time Standard:** UTC (`TIMESTAMPTZ`) in storage; IST (`Asia/Kolkata`) for business-rule date/Sunday checks and operator display.

> **Core Domain Rule:** A **scheduled re-attempt** (`tms_writes` action `reattempt` → `SUCCEEDED`, `ndr_events.resolution_outcome = 'reattempt_scheduled'`) is **NOT** a confirmed successful delivery. Final delivery status is tracked separately via `delivery_status` (`PENDING`, `REATTEMPT_SCHEDULED`, `DELIVERED`, `RTO_COMPLETED`, etc.) so rescue/RTO metrics are never inflated.

---

## 1. Entity-Relationship Diagram

```mermaid
erDiagram
    TENANTS ||--o{ NDR_EVENTS : owns
    TENANTS ||--o{ OPT_OUTS : scopes
    TENANTS ||--o{ INGESTION_CURSORS : tracks

    NDR_EVENTS ||--o| CONVERSATIONS : spawns
    NDR_EVENTS ||--o{ TMS_WRITES : mutates
    NDR_EVENTS ||--o{ VOICE_ATTEMPTS : falls_back
    NDR_EVENTS ||--o{ SHIPMENT_TIMELINE_EVENTS : records

    CONVERSATIONS ||--o{ MESSAGES : contains
    CONVERSATIONS ||--o{ LLM_USAGE_LEDGER : incurs
    CONVERSATIONS ||--o{ TMS_WRITES : triggers
    CONVERSATIONS ||--o{ AUDIT_LOGS : logs

    JOB_QUEUE }o--|| NDR_EVENTS : processes

    TENANTS {
        uuid id PK
        text name
        text tms_base_url
        text api_key_ref
        boolean active
    }

    NDR_EVENTS {
        uuid id PK
        uuid tenant_id FK
        text ndr_id UK
        text awb
        text brand
        text reason_code
        text courier_remark
        int attempt_no
        timestamptz attempted_at
        text payment_mode
        int cod_amount_inr
        text customer_phone_hash
        bytea customer_name_enc
        bytea customer_phone_enc
        text preferred_language
        bytea address_line1_enc
        text address_city
        text address_pincode
        jsonb items_json
        text state
        text resolution_outcome
        text delivery_status
        timestamptz sla_due_at
        timestamptz resolved_at
    }

    CONVERSATIONS {
        uuid id PK
        uuid ndr_event_id FK,UK
        text state
        text control_mode
        text detected_language
        int reminder_count
        timestamptz reminder_sent_at
        jsonb collected_slots_json
        jsonb proposed_action_json
        text human_takeover_by
        timestamptz last_customer_msg_at
        timestamptz closed_at
    }

    MESSAGES {
        uuid id PK
        uuid conversation_id FK
        text external_msg_id
        text direction
        text sender_type
        text channel
        text body_redacted
        bytea body_enc
        text language
        jsonb metadata_json
        timestamptz created_at
    }

    TMS_WRITES {
        uuid id PK
        uuid ndr_event_id FK
        uuid conversation_id FK
        text action_type
        text idempotency_key UK
        text state
        jsonb request_payload_sanitized
        int attempt_count
        int last_http_status
        text last_error_code
        timestamptz next_retry_at
        timestamptz succeeded_at
    }

    VOICE_ATTEMPTS {
        uuid id PK
        uuid ndr_event_id FK
        text state
        text provider_call_id
        int attempt_no
        int duration_sec
        text outcome_summary
        int cost_paise
        timestamptz initiated_at
    }

    OPT_OUTS {
        uuid id PK
        uuid tenant_id FK
        text phone_hash UK
        text source
        text trigger_ndr_id
        text tms_sync_state
        timestamptz opted_out_at
    }

    PINCODE_CACHE {
        text pincode PK
        boolean serviceable
        text city
        jsonb raw_flags
        timestamptz checked_at
        timestamptz expires_at
    }

    LLM_USAGE_LEDGER {
        uuid id PK
        uuid conversation_id FK
        text model
        int input_tokens
        int output_tokens
        numeric cost_inr
        int latency_ms
        boolean pii_redacted_verified
        timestamptz created_at
    }

    SHIPMENT_TIMELINE_EVENTS {
        uuid id PK
        uuid ndr_event_id FK
        text event_type
        text actor_type
        text summary
        jsonb payload_sanitized
        timestamptz occurred_at
    }

    AUDIT_LOGS {
        uuid id PK
        text actor_id
        text actor_role
        text action
        text entity_type
        uuid entity_id
        jsonb diff_sanitized
        timestamptz created_at
    }

    JOB_QUEUE {
        uuid id PK
        uuid ndr_event_id FK
        text job_type
        text dedupe_key UK
        text status
        int attempts
        int max_attempts
        timestamptz run_at
        text locked_by
        timestamptz locked_at
    }

    INGESTION_CURSORS {
        uuid id PK
        uuid tenant_id FK
        text source
        text cursor_value
        timestamptz last_polled_at
    }
```

---

## 2. Entity Specifications & Key Indexes

| Table | Purpose & Constraints | Key Indexes |
|---|---|---|
| `tenants` | Multi-tenant config pointing to TMS sandbox or prod; stores secret *reference* only (never plaintext key). | `UNIQUE(name)` |
| `ndr_events` | Canonical NDR record mirroring exact supplied fields (`ndr_id`, `awb`, `brand`, `reason_code`, `courier_remark`, `attempt_no`, `attempted_at`, `payment_mode`, `cod_amount`, `items`, plus encrypted PII & `customer_phone_hash`). Tracks `state`, `resolution_outcome`, and distinct `delivery_status`. | `UNIQUE(tenant_id, ndr_id)`, `(state, sla_due_at)`, `(customer_phone_hash)`, `(awb)` |
| `conversations` | One active conversation per NDR. Holds `control_mode` (`AI` \| `HUMAN`), `reminder_count` (`CHECK (reminder_count <= 1)`), `collected_slots_json`, and `proposed_action_json` staged for customer confirmation. | `UNIQUE(ndr_event_id)`, `(state, updated_at)`, `(control_mode, state)` |
| `messages` | Inbound/outbound chat turns. Stores `body_redacted` for LLM/analytics safety and `body_enc` if raw replay is needed by authorized ops. Deduplicates inbound webhook retries on `external_msg_id`. | `(conversation_id, created_at)`, `UNIQUE(conversation_id, external_msg_id) WHERE external_msg_id IS NOT NULL` |
| `tms_writes` | Durable outbox for every mutating TMS call (`reattempt`, `address_update`, `prepaid`, `rto`, `opt_out`). **`idempotency_key` is generated and committed *before* the HTTP call** and reused across all retries. | `UNIQUE(idempotency_key)`, `(state, next_retry_at)`, `(ndr_event_id, action_type)` |
| `voice_attempts` | Fallback voice lifecycle, separate from chat. Gated on `opt_outs`. Stores `cost_paise` for unit-economics ledger. | `(ndr_event_id, attempt_no)`, `(state)` |
| `opt_outs` | Permanent suppression registry keyed by HMAC-SHA256 `phone_hash`. Never deleted on conversation close. Tracks `tms_sync_state` to confirm TMS opt-out endpoint succeeded. | `UNIQUE(tenant_id, phone_hash)` |
| `pincode_cache` | Short-TTL cache for TMS pincode serviceability checks (conserves the 30 req/min rate limit). | `PRIMARY KEY(pincode)`, `(expires_at)` |
| `llm_usage_ledger` | Per-call token counts, latency, `cost_inr`, and `pii_redacted_verified` flag to report live **cost per rescued shipment (≤ ₹10)**. | `(conversation_id)`, `(created_at)` |
| `shipment_timeline_events` | Append-only event stream powering the ops shipment timeline (ingestion, outreach, reminder, pincode check, confirmation, write-back, takeover, delivery confirmation). | `(ndr_event_id, occurred_at)` |
| `audit_logs` | Immutable security/compliance log for human takeovers, manual overrides, opt-outs, and policy blocks. | `(entity_type, entity_id, created_at)`, `(actor_id, created_at)` |
| `job_queue` | Postgres-backed durable worker queue (`FOR UPDATE SKIP LOCKED`) for `OUTREACH_INIT`, `REMINDER_CHECK`, `TMS_WRITE`, `TMS_RECONCILE`, `VOICE_FALLBACK`. | `(status, run_at)`, `UNIQUE(dedupe_key)` |
| `ingestion_cursors` | Persists last polled page/timestamp per tenant so poller resumes seamlessly after restarts and overlaps safely. | `UNIQUE(tenant_id, source)` |

### 2.1 Distinguishing Scheduled Re-attempt vs. Confirmed Delivery

| Field | Example Values | Meaning |
|---|---|---|
| `ndr_events.state` | `RESOLVED` | The *NDR workflow* finished (action captured & written to TMS, or politely closed). |
| `ndr_events.resolution_outcome` | `reattempt_scheduled`, `address_updated`, `prepaid_link_sent`, `rto_confirmed`, `closed_abusive`, `escalated_no_reply`, `opted_out` | What action the rescue desk/AI took. |
| `ndr_events.delivery_status` | `PENDING`, `REATTEMPT_SCHEDULED`, `PREPAID_LINK_PENDING`, `DELIVERED`, `FAILED_AGAIN`, `RTO_INITIATED`, `RTO_COMPLETED` | Physical parcel outcome from courier/TMS — **only `DELIVERED` counts as confirmed successful delivery.** |

### 2.2 PII Storage & Encryption

- `customer_name_enc`, `customer_phone_enc`, `address_line1_enc`, and `messages.body_enc` use application-layer envelope encryption (AES-256-GCM / KMS-backed key; never stored in repo).
- `customer_phone_hash` uses `HMAC-SHA256(pepper, E164_phone)` for constant-time opt-out lookups without exposing raw phone numbers.
- All logs, `request_payload_sanitized`, `payload_sanitized`, `diff_sanitized`, and LLM prompts omit raw phone numbers, names, and street addresses.

---

## 3. State Machines

### 3.1 NDR State Machine

Allowed states: `NEW`, `PROCESSING`, `CONTACT_PENDING`, `CONTACTED`, `RESOLVED`, `NEEDS_HUMAN`, `OPTED_OUT`.

```mermaid
stateDiagram-v2
    [*] --> NEW
    NEW --> PROCESSING : Ingested & validated
    PROCESSING --> OPTED_OUT : Existing opt-out hit
    PROCESSING --> CONTACT_PENDING : Eligible, outreach job queued
    PROCESSING --> NEEDS_HUMAN : Malformed/blocked/policy exception
    CONTACT_PENDING --> CONTACTED : Initial outreach sent
    CONTACT_PENDING --> OPTED_OUT : Opt-out recorded pre-send
    CONTACT_PENDING --> NEEDS_HUMAN : Outreach failed permanently
    CONTACTED --> RESOLVED : Confirmed action written to TMS\nor polite closure (abuse)
    CONTACTED --> NEEDS_HUMAN : No reply after 1 reminder,\nor escalation/write failure
    CONTACTED --> OPTED_OUT : Customer sends STOP\n(confirm once, call opt-out API)
    NEEDS_HUMAN --> RESOLVED : Human completes resolution
    NEEDS_HUMAN --> OPTED_OUT : Customer opts out during takeover
    RESOLVED --> [*]
    OPTED_OUT --> [*]
```

*Guard:* `OPTED_OUT` is **terminal** for outbound messaging (even if a human clicks retry). Only `tms_sync_state` retries until the TMS opt-out endpoint succeeds.

---

### 3.2 Conversation State Machine

Allowed states: `CREATED`, `ACTIVE`, `WAITING_CUSTOMER`, `COLLECTING_INFO`, `AWAITING_CONFIRMATION`, `PROCESSING_TMS`, `RESOLVED`, `NEEDS_HUMAN`, `CLOSED`, `OPTED_OUT`.

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> ACTIVE : Conversation initialized
    ACTIVE --> WAITING_CUSTOMER : Initial greeting sent
    WAITING_CUSTOMER --> COLLECTING_INFO : Customer replies w/ partial/invalid info\n(e.g., 5-digit pincode, missing landmark)
    WAITING_CUSTOMER --> AWAITING_CONFIRMATION : All valid slots captured on first reply
    WAITING_CUSTOMER --> CLOSED : Abusive → polite close (no write-back)
    WAITING_CUSTOMER --> NEEDS_HUMAN : 1 reminder sent & no reply,\nor human takeover
    WAITING_CUSTOMER --> OPTED_OUT : STOP detected (confirm once)

    COLLECTING_INFO --> COLLECTING_INFO : Invalid/unserved pincode or missing field;\noff-topic redirect; no-promise refusal
    COLLECTING_INFO --> AWAITING_CONFIRMATION : All required fields valid\n(pincode API OK, date/slot valid)
    COLLECTING_INFO --> CLOSED : Abusive → polite close (no write-back)
    COLLECTING_INFO --> NEEDS_HUMAN : Max turns / operator takeover
    COLLECTING_INFO --> OPTED_OUT : STOP detected

    AWAITING_CONFIRMATION --> PROCESSING_TMS : Explicit customer YES\n(creates idempotent tms_writes row)
    AWAITING_CONFIRMATION --> COLLECTING_INFO : Customer changes details / says NO
    AWAITING_CONFIRMATION --> CLOSED : Abusive → polite close
    AWAITING_CONFIRMATION --> NEEDS_HUMAN : Reminder expired / takeover
    AWAITING_CONFIRMATION --> OPTED_OUT : STOP detected

    PROCESSING_TMS --> RESOLVED : TMS write SUCCEEDED
    PROCESSING_TMS --> NEEDS_HUMAN : TMS write FAILED / stuck UNKNOWN

    NEEDS_HUMAN --> PROCESSING_TMS : Operator confirms TMS action
    NEEDS_HUMAN --> RESOLVED : Operator resolves
    NEEDS_HUMAN --> CLOSED : Operator closes without action
    NEEDS_HUMAN --> OPTED_OUT : STOP detected

    RESOLVED --> [*]
    CLOSED --> [*]
    OPTED_OUT --> [*]
```

*Guards:*
- `reminder_count` can never exceed **1**.
- `PROCESSING_TMS` is unreachable without explicit confirmation (`AWAITING_CONFIRMATION` + affirmative customer turn) OR explicit authenticated human override.
- `CLOSED` is used for polite non-write-back terminations (e.g., abusive customer); `RESOLVED` is used when a rescue/RTO outcome is finalized.

---

### 3.3 TMS Write State Machine

Allowed states: `PENDING`, `IN_PROGRESS`, `SUCCEEDED`, `FAILED`, `UNKNOWN`, `RECONCILING`.

```mermaid
stateDiagram-v2
    [*] --> PENDING : Row created w/ unique Idempotency-Key
    PENDING --> IN_PROGRESS : Rate-limit token acquired, HTTP call started
    IN_PROGRESS --> SUCCEEDED : HTTP 2xx confirmed
    IN_PROGRESS --> PENDING : Retryable 429/5xx BEFORE server commit\n(same Idempotency-Key, backoff)
    IN_PROGRESS --> FAILED : Non-retryable 4xx (e.g., business rejection)\nor retry budget exhausted
    IN_PROGRESS --> UNKNOWN : Network timeout / connection reset\n(server outcome ambiguous)
    UNKNOWN --> RECONCILING : Reconciliation worker queries TMS state
    RECONCILING --> SUCCEEDED : TMS confirms mutation landed
    RECONCILING --> PENDING : TMS confirms NOT applied\n(retry w/ SAME Idempotency-Key)
    RECONCILING --> FAILED : Cannot confirm after max checks\n→ escalate to NEEDS_HUMAN
    SUCCEEDED --> [*]
    FAILED --> [*]
```

*Critical Guard:* `idempotency_key` is immutable for the lifetime of a `tms_writes` row. Retrying after timeout **must never** mint a new key.

---

### 3.4 Voice Fallback State Machine

Allowed states: `NOT_REQUIRED`, `QUEUED`, `INITIATED`, `ANSWERED`, `COMPLETED`, `FAILED`, `OPTED_OUT`.

```mermaid
stateDiagram-v2
    [*] --> NOT_REQUIRED
    NOT_REQUIRED --> QUEUED : Eligible unreachable/no-reply policy\n(feature flag enabled & not opted out)
    NOT_REQUIRED --> OPTED_OUT : Opt-out recorded
    QUEUED --> OPTED_OUT : Opt-out check fails before dial
    QUEUED --> INITIATED : Telephony call dispatched
    INITIATED --> ANSWERED : Customer picks up
    INITIATED --> FAILED : Busy / no answer / network failure
    ANSWERED --> COMPLETED : Outcome captured & synced to NDR
    ANSWERED --> FAILED : Dropped mid-call without outcome
    ANSWERED --> OPTED_OUT : Customer says STOP on call
    FAILED --> QUEUED : Retry permitted (within cap & not opted out)
    COMPLETED --> [*]
    OPTED_OUT --> [*]
```

*Guard:* Voice checks `opt_outs` immediately before transitioning `QUEUED → INITIATED`. During the 5-day pilot, voice remains disabled/mocked behind a configuration flag to honor the **≤ ₹10/rescued shipment** target while preserving full architectural readiness.
