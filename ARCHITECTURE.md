# Architecture — Dellivery NDR Rescue

This document reflects the **implemented** system architecture (Phases 0–7 + In-Browser Multilingual Voice + Vercel Serverless support), covering both **Persistent Node** (Docker / Render / local) and **Vercel Serverless** execution modes. See [docs/architecture.md](docs/architecture.md) for the original Phase 0 blueprint and [docs/database-design.md](docs/database-design.md) for field-level schema notes.

---

## 1. System Architecture Diagram

```mermaid
flowchart TD
    CUST["Customer Browser\n(/, /chat/:token, /chat/:token/address)"]
    OPS["Operations Browser\n(/ops/* — JWT + RBAC)"]
    EVAL_EXT["Hidden Evaluator\n(Staging/Eval only)"]
    TMS["Dellivery TMS API\n30 req/min | Flaky 5xx | Idempotency-Key"]

    subgraph APP["Express Application (backend/src/app.ts)"]
        API["REST API (/api/v1/*, /health)\nZod + Rate Limit + PII Redaction"]
        EVAL_API["Hidden Eval API (/api/eval/*)\n404 unless ENABLE_EVAL_ENDPOINTS=true"]
        HOOKS["TMS Webhook Receiver\n(POST /api/v1/webhooks/tms/:token)"]
        CRON["Cron Drain Endpoint\n(GET|POST /api/v1/internal/cron/worker)\nCRON_SECRET required"]
        VHTTP["HTTP Voice Turn\n(POST /api/v1/conversations/session/voice-turn)"]
        VWS["WS Voice Gateway (Persistent Node)\n(/api/v1/voice/browser-stream)"]
        SSE["SSE Hub (in-memory on Node;\n12s polling fallback on Vercel)"]
    end

    subgraph CORE["Domain & Integration Services"]
        ORCH["ConversationOrchestrator\n(State Machine + Safety + Script Lock)"]
        TMS_SVC["TmsClient + PostgresTmsRateLimiter\n+ TmsWriteService + TmsIngestionService"]
        VOICE_SVC["VoiceCallService + Compliance Gate\n(TRAI 1601; MockVoiceProvider default)"]
        DRAIN["backgroundJobDrain.service.ts\n(FOR UPDATE SKIP LOCKED + Lease Recovery)"]
    end

    subgraph SARVAM["Sarvam AI (Exclusive Providers)"]
        LLM["sarvam-105b\nPOST /v2/chat/completions"]
        STT_WS["saaras:v4 WS Realtime\n(audio_input -> text/language)"]
        STT_REST["saaras:v4 REST\nPOST /speech-to-text"]
        TTS["bulbul:v4-flash TTS\n(EN/HI configured; TA honest notice)"]
    end

    PG[("PostgreSQL 15 + Prisma ORM\n22 Models | 6 Migrations\nEncrypted PII + Durable Job Queue")]
    WORKER["Persistent Worker (worker/src/index.ts)\n2s Poll + Periodic TMS Sync/Reconcile"]

    CUST -->|HTTPS| API
    CUST -->|HTTPS Audio Clip| VHTTP
    CUST <-->|WSS PCM16 (Node only)| VWS
    OPS -->|HTTPS| API
    OPS <-.->|SSE / 12s Polling| SSE
    EVAL_EXT -->|HTTPS| EVAL_API

    TMS -->|POST ndr.created| HOOKS
    TMS_SVC <-->|Bearer + 24 req/min cap| TMS

    API --> ORCH
    API --> TMS_SVC
    API --> VOICE_SVC
    EVAL_API --> ORCH
    EVAL_API --> TMS_SVC
    HOOKS --> DRAIN
    CRON --> DRAIN

    VWS <--> STT_WS
    VWS --> ORCH
    VWS --> TTS
    VHTTP --> STT_REST
    VHTTP --> ORCH
    VHTTP --> TTS

    ORCH <-->|Zero-PII JSON Schema| LLM
    ORCH --> PG
    TMS_SVC --> PG
    VOICE_SVC --> PG
    DRAIN <--> PG
    WORKER <--> PG
    WORKER --> TMS_SVC
    WORKER --> VOICE_SVC
```

### Dual Deployment Modes (Same Codebase, Zero Rule Drift)
| Concern | Persistent Node (`backend/src/index.ts` + `worker/src/index.ts`) | Vercel Serverless (`api/index.mjs` + `vercel.json`) |
|---------|-------------------------------------------------------------------|-----------------------------------------------------|
| Frontend | Vite dev / Nginx / Vercel | `frontend/dist` served from CDN |
| REST API & `/api/eval/*` | Express server on `0.0.0.0:3001` | Single cached Express handler (`api/index.mjs`) |
| In-Browser Voice | Realtime WS `/api/v1/voice/browser-stream` (`saaras:v4` WS) | Auto-fallback HTTP turn `POST /api/v1/conversations/session/voice-turn` (`saaras:v4` REST) |
| Ops Live Feed | In-memory SSE push (`GET /api/v1/ops/stream`) | Auto-switches after 2 SSE drops to honest 12s polling |
| Background Queue | Continuous 2s `worker` process | Durable DB write first + bounded inline drain + `CRON_SECRET`-gated `/api/v1/internal/cron/worker` |
| Carrier Exotel Phone WS | Ready behind TRAI 1601 gate (`mock` default) | **Not supported** (requires persistent WS host) |

---

## 2. Conversation & TMS Write Sequence

```mermaid
sequenceDiagram
    participant C as Customer
    participant A as API / Voice Turn
    participant O as ConversationOrchestrator
    participant S as sarvam-105b (Zero-PII)
    participant DB as PostgreSQL
    participant T as Dellivery TMS

    C->>A: Message (or voice -> saaras:v4 transcript)
    A->>O: handleCustomerMessage()
    O->>DB: Check OptOut, NEEDS_HUMAN stickiness, dedupe
    alt Deterministic fast-path (STOP / abuse / explicit human ask)
        O->>DB: Persist OPTED_OUT or NEEDS_HUMAN + emit SSE
        O-->>C: Immediate safe reply + DLV tracking code
    else Normal rescue turn
        O->>S: Redacted context + strict ndr_agent_decision schema
        S-->>O: Structured JSON (validated by Zod)
        O->>O: Script lock, sanitizeModelReplyText, banned-promise guard
        O->>DB: Persist message, ModelUsage, state -> AWAITING_CONFIRMATION
        O-->>C: Proposed action (never mutates TMS without confirmation)
        C->>A: Explicit confirmation (POST /session/confirm)
        O->>DB: Insert TmsWriteIntent (immutable idempotencyKey)
        O->>T: POST /v1/shipments/{awb}/... (Idempotency-Key, 24 req/min cap)
        alt HTTP 2xx
            T-->>O: Success -> TmsWriteIntent SUCCEEDED
        else Timeout / Network Error
            O->>DB: UNKNOWN -> RECONCILING (never creates new key)
        end
    end
```

---

## 3. Data Model (PostgreSQL 15 + Prisma — 22 Models, 6 Migrations)

### Migrations (Additive Only)
1. `20261225000000_init` — Core 14 entities, enums, PII encryption columns
2. `20261225020000_phase2_tms_reliability` — Rate limiter bucket, sync cursors, webhook events, `uq_active_reschedule_per_shipment` partial unique index
3. `20261225030000_phase3_sarvam_agent` — Agent state & multilingual metadata
4. `20261225040000_phase4_voice_ai` — Exotel/voice tracking & webhook dedupe
5. `20261225050000_phase6_evaluation` — Hidden eval context & evaluation run/result tables
6. `20261227000000_browser_voice_sessions` — Additive `BrowserVoiceSession` strictly separate from `VoiceCall`

### Entity Relationship Diagram

```mermaid
erDiagram
    BrandConfig ||--o{ Shipment : configures
    Shipment ||--o{ NdrEvent : has
    Shipment ||--o{ TimelineEvent : projects
    Shipment ||--o{ TmsWriteIntent : mutates
    NdrEvent ||--o{ Conversation : starts
    NdrEvent ||--o{ TmsWriteIntent : triggers
    Conversation ||--o{ Message : contains
    Conversation ||--o| ConversationOutcome : yields
    Conversation ||--o{ HumanTakeover : escalates
    Conversation ||--o{ VoiceCall : reminds_via_phone
    Conversation ||--o{ BrowserVoiceSession : chats_via_mic
    Conversation ||--o{ CustomerContactAttempt : logs
    Conversation ||--o{ ModelUsage : meters
    Conversation ||--o| EvalConversationContext : isolates_eval
    EvaluationRun ||--o{ EvaluationResult : records
```

### Complete Model Inventory (from `prisma/schema.prisma`)
| Group | Models | Key Constraints / Purpose |
|-------|--------|---------------------------|
| **Core Operations** | `BrandConfig`, `Shipment`, `NdrEvent`, `Conversation`, `Message`, `ConversationOutcome`, `TimelineEvent` | UUID PKs; external IDs (`awb`, `ndr_id`); AES-256-GCM encrypted PII columns; HMAC-SHA256 `customerPhoneHash` |
| **TMS Reliability** | `TmsWriteIntent`, `TmsRateLimitBucket`, `TmsSyncCursor`, `TmsWebhookEvent` | Immutable `idempotencyKey`, `logicalOperationKey`, partial unique index `uq_active_reschedule_per_shipment`, shared 24 req/min token bucket |
| **Safety & Takeover** | `OptOut`, `HumanTakeover`, `CustomerContactAttempt` | Unique `(tenantKey, phoneHash)` permanent opt-out across all channels; human takeover lock (`controlMode = HUMAN`) |
| **Voice (Strictly Separated)** | `VoiceCall`, `VoiceWebhookEvent`, `BrowserVoiceSession` | `VoiceCall` = outbound Exotel reminder only (consumes 1-reminder cap); `BrowserVoiceSession` = customer-initiated mic chat (never counts as a phone call) |
| **Async & Metering** | `BackgroundJob`, `ModelUsage` | `FOR UPDATE SKIP LOCKED`, `dedupeKey`, `leaseExpiresAt`, dead-letter cap; token usage ledger (INR cost computed only when rates configured) |
| **Evaluation (Isolated)** | `EvalConversationContext`, `EvaluationRun`, `EvaluationResult` | AES-256-GCM encrypted per-eval `tms_api_key` scoped by SHA-256 fingerprint; never read by live prompt builder |

### Core State Machines
- **NDR (`NdrState`):** `NEW` → `PROCESSING` → `CONTACT_PENDING` → `CONTACTED` → `RESOLVED` | `NEEDS_HUMAN` | `OPTED_OUT`
- **Conversation (`ConversationState`):** `CREATED` → `ACTIVE` → `WAITING_CUSTOMER` → `COLLECTING_INFO` | `COLLECTING_ADDRESS` | `COLLECTING_SLOT` → `AWAITING_CONFIRMATION` → `PROCESSING_TMS` | `RECONCILING` → `RESOLVED` | `NEEDS_HUMAN` | `CLOSED` | `OPTED_OUT`
- **TMS Write (`TmsWriteStatus`):** `PENDING` → `IN_PROGRESS` → `SUCCEEDED` | `FAILED` | `UNKNOWN` → `RECONCILING`
- **Voice (`VoiceCall`):** `NOT_REQUIRED` → `QUEUED` → `INITIATED` → `ANSWERED` → `COMPLETED` | `FAILED` | `OPTED_OUT`

> **Important distinction:** `REATTEMPT_SCHEDULED` ≠ `DELIVERED`, and `PREPAID_LINK_PENDING` ≠ payment collected (the TMS API converts `payment-mode` to `prepaid` but exposes no payment-link generation endpoint).

---

## 4. Structured AI Contract & Exact Tool Mapping
Defined in [backend/src/integrations/sarvam/schemas.ts](backend/src/integrations/sarvam/schemas.ts):
- Sarvam V2 JSON Schema name: **`ndr_agent_decision`** (`strict: true`, `additionalProperties: false`), re-validated server-side with `agentDecisionSchema` (Zod).
- Supported `GOLD_OUTCOME_ACTIONS` → `GOLD_TO_PRISMA_OUTCOME` → `OUTCOME_TO_TMS_ACTION`:
  - `reattempt` → `REATTEMPT` → `REATTEMPT` (`POST /v1/shipments/{awb}/reattempt`)
  - `address_update` → `ADDRESS_UPDATE` → `ADDRESS_UPDATE` (`POST /v1/shipments/{awb}/address`)
  - `prepaid` → `PREPAID` → `PREPAID_LINK` (`POST /v1/shipments/{awb}/payment-mode`)
  - `rto` → `RTO` → `RTO` (`POST /v1/shipments/{awb}/rto`)
  - `opt_out` → `OPT_OUT` → `OPT_OUT` (`POST /v1/shipments/{awb}/opt-out`)
  - `no_reply` / `close_politely` / `redirect` / `no_promise` → `null` (zero TMS mutation)

---

## 5. Key Engineering Trade-offs

| Decision | Trade-off Chosen | Why (vs. Alternative) |
|----------|------------------|-----------------------|
| **PostgreSQL durable queue (`FOR UPDATE SKIP LOCKED`) vs. Redis/BullMQ** | Slightly higher DB polling overhead | Eliminates a second stateful dependency, gives transactional enqueue with domain rows, and satisfies zero-Redis constraint |
| **Exclusive `sarvam-105b` (no LLM fallback)** | Single-vendor availability dependency | Strict assignment/model compliance + strong Indic language quality; bounded retries + `NEEDS_HUMAN` escalation handle outages |
| **Secure web form for `ADDRESS_ISSUE` (bypasses LLM)** | Pauses chat in `COLLECTING_ADDRESS` (lowers automated exact-outcome metric on 55/300 replay cases) | Prevents leaking raw street addresses to the LLM and guarantees 6-digit pincode + TMS serviceability check before any mutation |
| **Conservative 24 req/min DB rate limiter (vs. 30 req/min cap)** | Slightly slower bulk sync | Shared across backend + worker + eval requests; leaves headroom against clock skew and 429 cascades |
| **`UNKNOWN` → `RECONCILING` with immutable `Idempotency-Key`** | Temporary ambiguous state shown to customer | Never blindly retries with a new key (prevents duplicate reattempts or double RTO mutations against a flaky TMS) |
| **Dual Voice Transport (WS on Node, HTTP turn on Vercel)** | HTTP mode loses live streaming partial transcripts | Keeps Vercel Serverless working cleanly with real `saaras:v4` REST + `sarvam-105b` + `bulbul:v4-flash` without dropping voice or faking transcripts |
| **Mock Exotel + TRAI 1601 compliance gate** | Live outbound phone calling disabled by default | Avoids illegal/unverified +91 calling; Twilio DNO restricts +91 caller IDs; keeps recording off by default |
| **Honest `TAMIL_SPEAKER_NOT_CONFIGURED` fallback** | Tamil voice replies show text only when unset | Never invents an undocumented Bulbul v4 Flash speaker ID |
| **Inline drain + `CRON_SECRET` endpoint on Vercel** | Hobby cron is daily (`0 0 * * *`) | Durable PostgreSQL write always happens first; bounded inline drain handles webhooks/ops sync immediately; Pro upgrades cron to `* * * * *` |
| **In-memory SSE + 12s polling fallback** | Serverless Ops desk updates every 12s instead of sub-second push | Never falsely claims `"Live SSE"` when persistent connections drop across lambdas; zero extra broker required |
| **Zero INR cost guessing** | Displays *Cost unavailable* when rate env vars are unset | Never reports a fabricated `₹0` cost per rescue |

---

## 6. Security & Evaluation Isolation Boundaries
- **Zero-PII-to-LLM:** Phone numbers, names, emails, raw street addresses, and raw AWBs are stripped/masked before calling `sarvam-105b`; recursive log redaction strips secrets and query tokens (including SSE `access_token`).
- **Evaluation isolation:** `sample_conversations.jsonl` `gold.*` labels are imported only by `backend/src/evaluation/`, never by live agent code. Per-conversation `/api/eval/*` TMS keys are AES-256-GCM encrypted and never fall back to root `TMS_API_KEY`.
- **Upload/repo hygiene:** `.gitignore` and `.vercelignore` block `.env`, `.env.*`, `data/raw/`, and `*.zip`.
- **Auth boundaries:** Customer routes (`customer_chat` JWT) cannot access `/ops/*` (`ops` JWT + RBAC); `POST /api/v1/conversations/demo` is hard-disabled in production; `GET|POST /api/v1/internal/cron/worker` fails closed without `CRON_SECRET`.
