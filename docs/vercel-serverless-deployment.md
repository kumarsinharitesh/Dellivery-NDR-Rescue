# Vercel Serverless Deployment Guide (Zero Rule Violations)

This guide deploys the **full-stack Dellivery NDR Rescue platform** (React/Vite SPA + Express REST API + Hidden Evaluation APIs + Sarvam 105B + `saaras:v4` / `bulbul:v4-flash` HTTP voice turns + PostgreSQL durable queue drain) directly onto **Vercel** using **Vercel Services** (`services.backend` + `services.frontend` in root `vercel.json`) plus a managed PostgreSQL pooler (e.g., Neon or Supabase).

The existing persistent-host deployment (`backend/src/index.ts`, `worker/src/index.ts`, `render.yaml`, Dockerfiles) remains **completely intact** and unmodified.

> **Why `worker` is not a `runtime: "container"` service in `vercel.json`:** `worker/src/index.ts` is an infinite PostgreSQL polling loop that does not listen on an HTTP `$PORT`, `worker/Dockerfile` requires repository-root build context (`backend/`, `prisma/`, `package-lock.json`), and Vercel's container runtime scales idle HTTP containers down after 5 minutes. Background jobs instead run via PostgreSQL `FOR UPDATE SKIP LOCKED` inline drain + `CRON_SECRET`-authenticated `/api/v1/internal/cron/worker`. No HTTP `bindings` are declared because `frontend` calls `/api/*` and `/health` from the browser (same-origin) and `backend` ↔ `worker` coordinate through PostgreSQL rather than HTTP.

## 1. What Works 100% Natively on Vercel Serverless
- **Frontend SPA** (`/`, `/chat/:conversationToken`, `/chat/:conversationToken/address`, `/ops/*`) from `frontend/dist`.
- **All REST APIs** (`/health`, `/api/v1/conversations/*`, `/api/v1/ndr/*`, `/api/v1/shipments/*`, `/api/v1/ops/*`, `/api/v1/analytics/*`, `/api/v1/webhooks/*`).
- **Hidden Evaluation Endpoints** (`/api/eval/conversations`, `/api/eval/conversations/:id/messages`) — strictly `404` unless `ENABLE_EVAL_ENDPOINTS=true`, zero gold-label leakage, zero auth bypass.
- **Sarvam 105B** conversation agent with full Zod validation, PII redaction, STOP bypass, sticky `NEEDS_HUMAN`, mandatory confirmations, and idempotent TMS writes.
- **In-Browser Multilingual Voice Chat (HTTP Turn Mode)** via `POST /api/v1/conversations/session/voice-turn`:
  - Uses real Sarvam `saaras:v4` REST STT (`POST https://api.sarvam.ai/speech-to-text`, `mode=codemix`)
  - Uses the exact same `ConversationOrchestrator` (`sarvam-105b`)
  - Uses real Sarvam `bulbul:v4-flash` TTS (honestly reports `TAMIL_SPEAKER_NOT_CONFIGURED` when `VOICE_SPEAKER_TAMIL` is empty)
  - Strictly tracks `BrowserVoiceSession` separately (never creates fake `VoiceCall` records, never consumes outbound reminders, never touches Exotel or TRAI 1601 gate)
  - Zero raw audio stored (ephemeral in-memory buffer only, capped at ~2.6 MB binary / 25s clip)
- **Durable PostgreSQL Job Queue** (no Redis added):
  - Webhooks and ops sync/reconcile actions persist `BackgroundJob` rows **first**, then run a bounded inline drain (`FOR UPDATE SKIP LOCKED` with lease expiry).
  - If an inline drain fails or times out, jobs stay safely in PostgreSQL for retry by `GET|POST /api/v1/internal/cron/worker` (authenticated strictly by `Authorization: Bearer <CRON_SECRET>` using `crypto.timingSafeEqual`).
- **Ops Console Live Updates**: `useSse` detects dropped SSE connections on serverless hosts and automatically switches to honest 12-second **Auto-refresh** polling instead of falsely displaying `"Live SSE"`.

## 2. Honest Platform Limitations on Vercel Serverless
Vercel Serverless Functions **do not** support long-lived inbound WebSockets or continuous 2-second polling loops:
1. **Carrier Exotel AgentStream phone WebSockets** require a persistent WebSocket host (use `render.yaml` / Docker when TRAI 1601 compliance is verified). Live outbound calling remains disabled (`VOICE_PROVIDER=mock`, `VOICE_FALLBACK_ENABLED=false`).
2. **Browser voice partial streaming**: On Vercel, the mic button automatically uses **HTTP Turn mode** (`Record → Send voice → saaras:v4 → sarvam-105b → bulbul:v4-flash WAV`) instead of live streaming WS partials. Set `VITE_VOICE_MODE=http` in Vercel to skip the initial WS handshake.
3. **Cron frequency**: `vercel.json` uses `"0 0 * * *"` (once daily) for **Vercel Hobby** compatibility. On **Vercel Pro**, change it to `"* * * * *"` for per-minute polling/reconciliation ticks (or trigger `/api/v1/internal/cron/worker` with `CRON_SECRET` from an external scheduler).
4. **Ops SSE**: Uses 12-second automatic HTTP polling fallback instead of cross-lambda SSE push.

## 3. Prerequisites
1. **Managed PostgreSQL with connection pooling** (e.g., [Neon](https://neon.tech) or [Supabase](https://supabase.com) PgBouncer pooler URL) — PostgreSQL 15+.
2. Apply all **6 existing Prisma migrations** ONCE from your local machine against the target database:
   ```bash
   DATABASE_URL="<direct-postgres-url>" npm run prisma:migrate:deploy
   ```
   Never run `prisma db push` in production.

## 4. Vercel Environment Variables
Set these in **Vercel Project → Settings → Environment Variables** (never commit values):

| Variable | Required | Value / Notes |
|----------|----------|---------------|
| `NODE_ENV` | Yes | `production` |
| `DATABASE_URL` | Yes | Pooled PostgreSQL URL (Neon/Supabase pooler) |
| `APP_ENCRYPTION_KEY` | Yes | Random >= 32 chars (`openssl rand -base64 32`) |
| `JWT_SECRET` | Yes | Random >= 32 chars |
| `CUSTOMER_TOKEN_SECRET` | Yes | Random >= 32 chars |
| `PHONE_HASH_PEPPER` | Recommended | Random >= 16 chars |
| `OPS_LOGIN_PASSCODE` | Recommended | Strong passcode for `/ops` login |
| `CRON_SECRET` | Yes (for Cron) | Random >= 16 chars (auto-sent by Vercel Cron) |
| `SERVERLESS_INLINE_DRAIN` | Optional | Auto-enabled on Vercel (`VERCEL=1`) |
| `CORS_ORIGIN` | Yes | Your Vercel URL, e.g. `https://your-app.vercel.app` |
| `TMS_BASE_URL` | Yes | `https://d2fx6o52qv8n2b.cloudfront.net` |
| `TMS_API_KEY` | For live TMS | Tenant API key (use separate tenant for eval/staging) |
| `SARVAM_API_KEY` | Yes | Server-side only — **never** prefix with `VITE_` |
| `SARVAM_MODEL` | Yes | `sarvam-105b` |
| `SARVAM_STT_MODEL` | Yes | `saaras:v4` |
| `SARVAM_TTS_MODEL` | Yes | `bulbul:v4-flash` |
| `ENABLE_EVAL_ENDPOINTS` | Yes | `false` in prod; `true` only on isolated eval project |
| `VOICE_PROVIDER` | Yes | `mock` (do not enable `exotel` without TRAI 1601) |
| `VOICE_FALLBACK_ENABLED` | Yes | `false` |
| `VOICE_RECORDING_ENABLED` | Yes | `false` |
| `VOICE_SPEAKER_ENGLISH` | Optional | `simran_en_customer` |
| `VOICE_SPEAKER_HINDI` | Optional | `ritu_hi_customer` |
| `VOICE_SPEAKER_TAMIL` | Optional | Leave blank until verified Tamil speaker ID exists |
| `VITE_VOICE_MODE` | Recommended | `http` (public flag — starts HTTP recording instantly) |

Do **not** set `VITE_API_BASE_URL` when deploying frontend + API together from the repository root — relative `/api/...` and `/health` calls stay same-origin.

## 5. Deploy Steps
1. Import the repository root (not `frontend/`!) into Vercel — Vercel reads root `vercel.json` and `.vercelignore`.
2. Verify Root Directory is `.` (blank) so `api/index.mjs`, `backend/dist`, `prisma/schema.prisma`, and `frontend/dist` build together.
3. Add the environment variables above and deploy.
4. Post-deploy checks:
   - `GET https://<your-app>.vercel.app/health` → `200` with `"connected": true`
   - `GET https://<your-app>.vercel.app/api/eval/conversations` → `404` when `ENABLE_EVAL_ENDPOINTS=false`
   - `GET https://<your-app>.vercel.app/api/v1/internal/cron/worker` (no header) → `401`
   - `GET https://<your-app>.vercel.app/api/v1/internal/cron/worker` with `Authorization: Bearer <CRON_SECRET>` → `200 {"ok":true,...}`
   - Open `/` and `/ops` in browser; confirm Ops login works and shows `"Auto-refresh"` polling indicator.

## 6. Security Notes
- `.vercelignore` excludes `.env`, `.env.*`, `data/raw/`, `*.zip`, `logs/`, `tests/`, and `docs/screenshots/`.
- `api/index.mjs` is the only serverless function (1/12 Hobby limit).
- All PII encryption, redaction, rate limits, JWT auth, RBAC, and hidden-eval boundaries are identical to the persistent Node server.
