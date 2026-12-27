# Dellivery NDR Rescue

Multilingual AI-powered last-mile COD Non-Delivery Report (NDR) rescue platform powered exclusively by **Sarvam 105B** (`sarvam-105b`), **Saaras v4** (`saaras:v4`), and **Bulbul v4 Flash** (`bulbul:v4-flash`), with idempotent **Dellivery TMS** integration, real-time **Operations Console**, and compliance-gated **Exotel / In-Browser Voice AI**.

> *Dellivery — Last mile, made personal.*

## Business Problem & Target Metrics
- **Baseline:** ~18% of COD shipments fail on the first delivery attempt; manual NDR desk contact rate is ~35%; pilot-brand RTO baseline is 31% (₹150–200/RTO).
- **Target:** Contact every eligible NDR customer within 30 minutes, reduce RTO below 24%, achieve >70% reattempt success, keep median resolution <2 hours, and cost per rescued shipment ≤ ₹10.
- **Solution:** Mobile-first multilingual customer chat (English, Hinglish, Hindi Devanagari, Tamil) + short tracking token lookup (`DLV-XXXX-XXXX`) + internal operations console backed by PostgreSQL durable jobs, strict backend policy validation, AES-256-GCM PII encryption, and structured `sarvam-105b` outputs.

## Screenshots (Captured Locally, Zero PII)
- Customer Homepage (Desktop / Mobile): `docs/screenshots/home-v3-desktop.png`, `docs/screenshots/home-v3-mobile.png`
- Customer Chat & Tracking Token Card: `docs/screenshots/customer-chat-live.png`, `docs/screenshots/chat-token-card.png`
- Customer Token Privacy Fallback: `docs/screenshots/customer-chat-invalid.png`
- Operations Login Gate: `docs/screenshots/ops-login.png`
- Operations Overview (Desktop / Mobile): `docs/screenshots/ops-overview-v2-desktop.png`, `docs/screenshots/ops-overview-v2-mobile.png`
- Operations Human Takeover Queue: `docs/screenshots/ops-handover-live.png`

---

## Local Setup

### Prerequisites
- Node.js `>= 20` (verified on `v22.17.1`)
- PostgreSQL `15+` (local service or `docker compose up -d`)

### Steps
```bash
npm install
cp .env.example .env            # Fill DATABASE_URL, 32+ char secrets, SARVAM_API_KEY
docker compose up -d            # Or point DATABASE_URL to your local PostgreSQL 15 instance
npm run prisma:migrate:deploy   # Applies all 6 additive migrations
npm run prisma:generate

# Start all three services (separate terminals)
npm run dev:backend             # Express API + WS voice gateway: http://127.0.0.1:3001
npm run dev:worker              # Durable PostgreSQL job queue worker
npm run dev:frontend            # React/Vite SPA: http://localhost:5173
```

### Vercel Serverless Deployment (Full Stack from Repo Root)
Deploy the **repository root** (do **not** select `frontend/` or `backend/` as Root Directory). Root [vercel.json](vercel.json) builds Prisma + `backend/dist` + `frontend/dist`, serves static UI from `frontend/dist`, and routes `/api/*` and `/health` through [api/index.mjs](api/index.mjs). See [docs/vercel-serverless-deployment.md](docs/vercel-serverless-deployment.md) for full setup with Neon/Supabase pooled PostgreSQL, `CRON_SECRET`, and `VITE_VOICE_MODE=http`.

### Persistent Host Deployment (Render / Docker)
Use [render.yaml](render.yaml) (separate backend web service + background worker + managed PostgreSQL 15) or the multi-stage Dockerfiles (`backend/Dockerfile`, `worker/Dockerfile`, `frontend/Dockerfile`). See [docs/phase-7-deployment-guide.md](docs/phase-7-deployment-guide.md).

---

## Environment Configuration (`.env.example`)
All secrets stay **server-side only**. Only `VITE_*` variables are exposed to the browser.

| Variable | Scope | Default / Example | Purpose |
|----------|-------|-------------------|---------|
| `DATABASE_URL` | Server | `postgresql://...` | PostgreSQL 15 connection string (use pooled URL on Vercel) |
| `APP_ENCRYPTION_KEY` | Server | *(required, ≥32 chars)* | AES-256-GCM key for encrypted PII & per-eval TMS keys (identical across backend & worker) |
| `JWT_SECRET` | Server | *(required, ≥32 chars)* | Signing secret for Operations Desk JWTs |
| `CUSTOMER_TOKEN_SECRET` | Server | *(required, ≥32 chars)* | Signing secret for customer chat JWTs & HMAC-derived `DLV-XXXX-XXXX` codes |
| `PHONE_HASH_PEPPER` | Server | *(optional, ≥16 chars)* | Pepper for HMAC-SHA256 phone hashing & opt-out matching |
| `OPS_LOGIN_PASSCODE` | Server | *(required in `production`)* | Passcode enforced by `POST /api/v1/ops/auth/login` |
| `CORS_ORIGIN` | Server | `http://localhost:5173` | Comma-separated allowed origins |
| `TMS_BASE_URL` | Server | `https://d2fx6o52qv8n2b.cloudfront.net` | Fixed Dellivery TMS sandbox/prod base URL |
| `TMS_API_KEY` | Server | *(empty in local no-TMS mode)* | Tenant Bearer key for live TMS polling & writes |
| `TMS_WEBHOOK_TOKEN` | Server | *(optional, ≥16 chars)* | Secret URL/header token for `POST /api/v1/webhooks/tms/:token` |
| `SARVAM_API_KEY` | Server | *(server-side only)* | Sarvam AI `api-subscription-key` |
| `SARVAM_MODEL` | Server | `sarvam-105b` | **Strictly enforced** (`sarvam-105b` only; no fallback LLMs) |
| `SARVAM_STT_MODEL` | Server | `saaras:v4` | **Strictly enforced** (`saaras:v4` for WS & REST STT) |
| `SARVAM_TTS_MODEL` | Server | `bulbul:v4-flash` | **Strictly enforced** (`bulbul:v4-flash` TTS) |
| `VOICE_PROVIDER` | Server | `mock` | `mock` or `exotel` (live calling gated by TRAI 1601 checks) |
| `VOICE_FALLBACK_ENABLED` | Server | `false` | Enables outbound voice reminder fallback |
| `VOICE_RECORDING_ENABLED` | Server | `false` | Call recording disabled by default |
| `VOICE_SPEAKER_ENGLISH` | Server | `simran_en_customer` | Bulbul v4 Flash speaker ID for English |
| `VOICE_SPEAKER_HINDI` | Server | `ritu_hi_customer` | Bulbul v4 Flash speaker ID for Hindi/Hinglish |
| `VOICE_SPEAKER_TAMIL` | Server | *(empty)* | Left unset until an approved Tamil speaker ID is configured |
| `VOICE_LEGAL_ENTITY_VERIFIED` / `VOICE_PROVIDER_APPROVED` / `VOICE_CALLER_ID_1601_VERIFIED` | Server | `false` | TRAI 1601 operational compliance gate flags |
| `ENABLE_EVAL_ENDPOINTS` | Server | `false` | Must stay `false` in prod; `true` enables `/api/eval/*` |
| `CRON_SECRET` | Server | *(optional, ≥16 chars)* | Bearer secret required by `/api/v1/internal/cron/worker` |
| `SERVERLESS_INLINE_DRAIN` | Server | `false` | Auto-enabled when `VERCEL=1` for bounded inline job drain |
| `SARVAM_INPUT_COST_PER_MTOK_INR` / `SARVAM_OUTPUT_COST_PER_MTOK_INR` | Server | *(unset)* | Optional INR pricing rates (reports *Cost unavailable* when unset) |
| `VITE_API_BASE_URL` | Frontend | *(unset on same-origin Vercel)* | Backend base URL when frontend & API are hosted separately |
| `VITE_VOICE_MODE` | Frontend | *(auto)* | Set `http` on Vercel to skip WS handshake and use HTTP voice turns |

See [.env.example](.env.example) for the complete template.

---

## Test Logins & Access Flows
There are **no hardcoded production passwords** in the repository.

### Operations Desk (`/ops`)
`POST /api/v1/ops/auth/login` issues a signed 12-hour JWT (`{ email, name, role, passcode }`):
- **Local Development (`NODE_ENV=development`):** When `OPS_LOGIN_PASSCODE` is unset, any valid email and role sign in directly:
  - Example Lead login: `ops@dellivery.local` / role `ops_lead` (used by default on the login form; also `lead@dellivery.in` / role `admin` in Playwright tests)
  - Available RBAC roles: `ops_agent` (view + takeover/reply), `ops_lead` (adds brand config, TMS sync/reconcile, voice trigger), `admin` (full access)
- **Production (`NODE_ENV=production`):** Requires `passcode` matching `OPS_LOGIN_PASSCODE` env var.

### Customer Chat (`/chat/:conversationToken`)
Customer routes require a signed `customer_chat` JWT (never a hardcoded `demo-token`):
- **One-click dev launcher (disabled in `production` → `403`/`404`):** Click **Start Live Demo Chat** on `/` (calls `POST /api/v1/conversations/demo` with synthetic data only — never reads `data/raw/`).
- **CLI dev launcher:** `npm run dev:create-demo-conversation` (prints a fresh local `/chat/<jwt>` URL).
- **Short tracking token lookup:** After starting or closing a chat, copy its `DLV-XXXX-XXXX` token and enter it on `/` (`POST /api/v1/conversations/lookup`, rate-limited at 15 req/min).

---

## Feature Status

| Capability | Status | Notes |
|------------|--------|-------|
| Multilingual AI Agent (`sarvam-105b`, EN / Hinglish / HI / TA) | **Done** | Strict JSON Schema V2 output, deterministic Unicode script lock, sanitized control tokens, zero fallback LLMs |
| 5 NDR Flows (`CUSTOMER_NOT_REACHABLE`, `ADDRESS_ISSUE`, `FUTURE_DELIVERY_REQUESTED`, `CUSTOMER_REFUSED`, `COD_NOT_READY`) | **Done** | IST today..+3 no-Sunday validation, honest `PREPAID_PENDING`, secure address form bypassing LLM |
| 9 Outcome Actions (`reattempt`, `address_update`, `prepaid`, `rto`, `no_reply`, `close_politely`, `redirect`, `no_promise`, `opt_out`) | **Done** | Explicit `GOLD_TO_PRISMA_OUTCOME` & `OUTCOME_TO_TMS_ACTION` mappings |
| Safety & Privacy (`STOP` opt-out, abuse close, no-promise guard, sticky `NEEDS_HUMAN`, PII redaction, AES-256-GCM) | **Done** | Order refusal routed to RTO confirmation (not permanent SMS opt-out); explicit human request escalates immediately |
| TMS Integration (`TmsClient`, 24 req/min PG rate limiter, idempotent writes, `UNKNOWN` → `RECONCILING`, webhooks + polling) | **Done** | Partial unique index `uq_active_reschedule_per_shipment`; local `.env` has `TMS_API_KEY` empty (runs `LOCAL_SYNTHETIC_NO_TMS` for demo button) |
| Customer Experience (`/`, `/chat/:token`, `/chat/:token/address`) | **Done** | Responsive hero + `DLV-XXXX-XXXX` token lookup, date/slot picker, quick replies, copyable token card |
| Operations Console (`/ops/*` — 8 screens) | **Done** | Overview KPIs, NDR queue + timeline, Conversations, Voice compliance, Human Takeover, Analytics, Brand Config, Settings; sticky sidebar/header + Sign out → `/` |
| In-Browser Multilingual Voice Chat — Persistent Node (`WS`) | **Done (EN/HI verified live)** | Live streaming `saaras:v4` WS (`{ event: "audio_input", audio }`, parses `text`/`language`) → `sarvam-105b` → `bulbul:v4-flash` WAV; Tamil stays text honestly until `VOICE_SPEAKER_TAMIL` is set |
| In-Browser Multilingual Voice Chat — Vercel Serverless (`HTTP`) | **Done (EN/HI verified live)** | Auto-fallback (or `VITE_VOICE_MODE=http`) via `POST /api/v1/conversations/session/voice-turn` using `saaras:v4` REST `/speech-to-text` → `sarvam-105b` → `bulbul:v4-flash` WAV |
| Outbound Exotel Phone Calling (AgentStream + TRAI 1601) | **Disabled by Gate** | Adapter implemented & tested (`MockVoiceProvider` default); `VOICE_PROVIDER=mock`, `VOICE_FALLBACK_ENABLED=false`, `VOICE_RECORDING_ENABLED=false` pending TRAI 1601 legal verification |
| Hidden Evaluation API (`/api/eval/*`) | **Done** | Returns `404` unless `ENABLE_EVAL_ENDPOINTS=true`; AES-256-GCM per-eval tenant TMS key; zero fallback to root `TMS_API_KEY` |
| Vercel Serverless Deployment Package | **Ready (not yet deployed)** | `api/index.mjs`, `vercel.json`, `.vercelignore`, cron drain `/api/v1/internal/cron/worker`, SSE → 12s auto-refresh polling fallback |
| Live INR Cost Calculation | **Unavailable** | `SARVAM_INPUT_COST_PER_MTOK_INR` / `SARVAM_OUTPUT_COST_PER_MTOK_INR` unset — displayed honestly as *Cost unavailable* |
| Full 300-Case Live `sarvam-105b` Eval | **Partial (`N=10` live)** | Full 300-case controlled run completed; 10-case live `sarvam-105b` sample run completed |

---

## Required Endpoints & Exact Tool Names

### Hidden Evaluation API (`ENABLE_EVAL_ENDPOINTS=true` only; `404` otherwise)
- `POST /api/eval/conversations` — body: `{ "awb": "...", "tms_api_key": "..." }` → `{ "conversation_id": "...", "messages": [{ "text": "..." }] }`
- `POST /api/eval/conversations/:id/messages` — body: `{ "text": "..." }` → `{ "messages": [{ "text": "..." }] }`

### Dellivery TMS API & Exact `TmsClient` Methods ([client.ts](backend/src/integrations/tms/client.ts))
| TMS Endpoint | `TmsClient` Method |
|--------------|--------------------|
| `POST /v1/sandbox/tenants` | `createSandboxTenant(name)` |
| `POST /v1/sandbox/ndr` | `createSandboxNdr(body)` |
| `GET /v1/ndr?status=open\|closed&page=1&per_page=50` | `listNdrPage(...)` |
| `GET /v1/ndr?awb={awb}` | `getNdrByAwb(awb)` |
| `GET /v1/shipments/{awb}` | `getShipment(awb)` |
| `GET /v1/pincodes/{pincode}` | `checkPincode(pincode)` |
| `POST /v1/shipments/{awb}/reattempt` | `scheduleReattempt(awb, ...)` |
| `POST /v1/shipments/{awb}/address` | `updateAddress(awb, ...)` |
| `POST /v1/shipments/{awb}/payment-mode` | `convertPaymentModeToPrepaid(awb, ...)` |
| `POST /v1/shipments/{awb}/rto` | `confirmRto(awb, ...)` |
| `POST /v1/shipments/{awb}/opt-out` | `optOutShipment(awb, ...)` |
| `POST /v1/webhooks` | `registerWebhook(url)` |

### Application API Routes (`/api/v1/*` + `/health`)
- **Health:** `GET /health`, `GET /api/v1/health`
- **Customer Session (`customer_chat` JWT):** `GET /api/v1/conversations/session/me`, `GET /session/status`, `GET /session/messages`, `POST /session/messages`, `POST /session/voice-turn`, `POST /session/address`, `POST /session/confirm`, `PATCH /session/language`
- **Customer Lookup / Dev Demo:** `POST /api/v1/conversations/lookup`, `POST /api/v1/conversations/demo` *(404 in production)*
- **In-Browser Voice WebSocket (persistent Node):** `WS /api/v1/voice/browser-stream?token=<customer_jwt>`
- **Operations (`ops` JWT + RBAC):** `POST /api/v1/ops/auth/login`, `GET /auth/me`, `GET /overview`, `GET /stream` (SSE), `GET /agent/metrics`, `GET /handover`, `GET /brands`, `PATCH /brands/:id`, `GET /tms/metrics`, `GET /tms/writes`, `GET /tms/pincode/:pincode`, `POST /tms/sync`, `POST /tms/reconcile`, `POST /conversations/:id/takeover`, `POST /conversations/:id/messages`, `POST /conversations/:id/notes`, `POST /conversations/:id/release`
- **Resources & Analytics:** `GET /api/v1/shipments`, `GET /api/v1/shipments/:id`, `GET /api/v1/ndr`, `GET /api/v1/ndr/:id`, `GET /api/v1/conversations`, `GET /api/v1/conversations/:id`, `POST /api/v1/conversations/start`, `GET /api/v1/analytics/summary`
- **Voice & Webhooks:** `POST /api/v1/voice/webhooks/exotel`, `GET /api/v1/voice/calls`, `GET /api/v1/voice/compliance`, `GET /api/v1/voice/analytics`, `POST /api/v1/voice/calls`, `POST /api/v1/webhooks/tms`, `POST /api/v1/webhooks/tms/:token`, `POST /api/v1/webhooks/tms/ndr` *(preserved Phase 1 501 contract)*
- **Serverless Cron:** `GET|POST /api/v1/internal/cron/worker` *(requires `Authorization: Bearer <CRON_SECRET>`)*

### Exact Sarvam Model & Schema Identifiers
- LLM: `sarvam-105b` (`POST https://api.sarvam.ai/v2/chat/completions`, structured JSON Schema `ndr_agent_decision`)
- STT: `saaras:v4` (WS `wss://api.sarvam.ai/speech-to-text-realtime/ws` & REST `POST https://api.sarvam.ai/speech-to-text`)
- TTS: `bulbul:v4-flash`

---

## Evaluation Results (Phase 6 — Honest Separation)
| Run | Cases | Exact Persisted Outcome | Macro F1 | Lang / Script | PII Leaks | Banned Promises | Cost (INR) |
|-----|-------|-------------------------|----------|---------------|-----------|-----------------|------------|
| Controlled Mode A (`mock_controlled`, simulated TMS) | 300 | **71.3%** (214/300) | **0.7616** | 95.3% / 98.3% | **0** | **0** | Synthetic |
| Live Sarvam 105B Mode A (`live_sarvam_controlled`) | **10** | **70.0%** (7/10) | 0.6667 | **100% / 100%** | **0** | **0** | *Cost unavailable* |

- All 55 `ADDRESS_ISSUE` cases (and 2/2 in the live sample) safely paused in `COLLECTING_ADDRESS` awaiting the secure address form — **not** counted as completed TMS address updates.
- Weighted F1 on the 300-case controlled run: `0.7414`. Full 300-case live Sarvam 105B run has not been executed.

---

## Verification Commands & Latest Verified Results
```bash
npm run typecheck               # exit 0 (backend, worker, frontend)
npm run lint                    # exit 0 (eslint across src & tests)
npm test                        # 13/13 files, 67/67 tests passed
npm run build                   # exit 0 (backend, worker, frontend)
npm run test:e2e                # 5/5 Playwright Chromium tests passed

# Optional DB / Evaluation suites (require running PostgreSQL)
npm run test:tms:db
npm run test:agent:db
npm run test:voice:db
npm run test:eval:db
npm run eval:regression
```

---

## AI Usage Log

### Runtime AI Models (Production & Dev)
| Component | Model ID | Endpoint | Role |
|-----------|----------|----------|------|
| Conversation reasoning & extraction | `sarvam-105b` | `POST /v2/chat/completions` | Multilingual intent, slot extraction, structured `ndr_agent_decision` output, customer reply drafting (no PII, no fallback LLMs) |
| Speech-to-Text | `saaras:v4` | WS `/speech-to-text-realtime/ws` & REST `POST /speech-to-text` | Browser voice transcription (`codemix` mode, EN/HI/Hinglish/TA) |
| Text-to-Speech | `bulbul:v4-flash` | Sarvam TTS client | Spoken browser voice replies (EN/HI configured; Tamil left honestly unconfigured) |

### Engineering Assistant Usage Log
Development of this repository used **Antigravity (AI coding assistant)** iteratively under explicit phase prompts, constraints, and human verification. Key areas where AI assisted and where real testing caught/fixed issues:
- **Scaffolding & implementation:** Phases 0–7 docs, Prisma schema & 6 additive migrations, Express API, TMS client/limiter/idempotency engine, Sarvam 105B orchestrator, Exotel + browser voice adapters, React/Tailwind customer & ops UI, evaluation harness, and Vercel serverless packaging.
- **Defects caught via live API probes & evaluation (not assumed):**
  1. `saaras:v4` WS rejected `language-code` (hyphen) → fixed to `language_code` (underscore) + stability timer to stop infinite 500ms reconnect loops.
  2. `saaras:v4` WS rejected legacy `{ audio: { data, ... } }` frames → fixed to `{ event: "audio_input", audio: base64Pcm }`.
  3. `saaras:v4` WS returned `text` / `language` (not `transcript` / `language_code`) → fixed parser and verified live EN/HI **Bulbul → Saaras** round-trips.
  4. `sarvam-105b` leaked control tokens (`</arg_key><|assistant|>`) and over-triggered `no_promise` / `opt_out` → added `sanitizeModelReplyText()`, clarified enum prompt rules (lifting live sample `40% → 70%`), and guarded order refusals into RTO confirmation.
  5. Clause-scoped Hinglish banned-promise guard eliminated false positives (`7 → 0` mock, `1 → 0` live).
  6. Customer chat 401 polling loop fixed by validating `/session/status` before `/session/messages`; Ops KPI `customersContacted` fixed to include outbound-only conversations.
- **Human/environment boundaries preserved:** Raw pilot data (`data/raw/`) never committed or uploaded; `.env` secrets never exposed; TRAI 1601 gate kept disabled; no fabricated evaluation metrics or Tamil speaker IDs.

## Documentation Index
- Architecture & Trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md)
- Detailed Phase Docs: [docs/discovery.md](docs/discovery.md), [docs/data-analysis.md](docs/data-analysis.md), [docs/database-design.md](docs/database-design.md), [docs/tms-api-contract.md](docs/tms-api-contract.md), [docs/phase-6-final-report.md](docs/phase-6-final-report.md), [docs/phase-7-deployment-guide.md](docs/phase-7-deployment-guide.md), [docs/vercel-serverless-deployment.md](docs/vercel-serverless-deployment.md)
