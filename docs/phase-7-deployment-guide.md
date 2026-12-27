# Phase 7 Deployment Guide (Vercel + Render + Managed PostgreSQL)

## 1. Architecture Overview
- **Frontend:** Vercel (Vite + React SPA from `frontend/` using `frontend/vercel.json`)
- **Backend API:** Render Web Service (`render.yaml` → `dellivery-ndr-backend`, always-on `starter`, region `singapore`, supports SSE & persistent Exotel WebSockets)
- **Background Worker:** Render Background Worker (`render.yaml` → `dellivery-ndr-worker`, always-on `starter`, same DB + `APP_ENCRYPTION_KEY`)
- **Database:** Render Managed PostgreSQL 15 (`dellivery-ndr-postgres`, migrations applied once via `preDeployCommand: npx prisma migrate deploy --schema=prisma/schema.prisma`)
- **No Redis required:** Existing PostgreSQL durable queue (`FOR UPDATE SKIP LOCKED`) handles all async jobs.

## 2. Environment Separation
| Setting | Local Dev | Staging / Evaluation | Production |
|---------|-----------|---------------------|------------|
| Database | Local Postgres 15 | Isolated Staging DB | Managed Render Postgres |
| `NODE_ENV` | `development` | `production` | `production` |
| `TMS_API_KEY` | Empty / sandbox | Isolated eval tenant | Approved production key |
| `ENABLE_EVAL_ENDPOINTS` | `false` (toggle for test) | **`true`** | **`false`** |
| `VOICE_PROVIDER` | `mock` | `mock` | `mock` (until TRAI 1601 verified) |
| `VOICE_FALLBACK_ENABLED` | `false` | `false` | `false` |
| `OPS_LOGIN_PASSCODE` | Optional | Strong random secret | Strong random secret |

## 3. Exact Variable Checklist (from `backend/src/config/env.ts`)
Generate distinct 32-byte secrets per environment (`openssl rand -base64 32`):
- `DATABASE_URL` (auto-linked from Render Postgres)
- `APP_ENCRYPTION_KEY` (**MUST be identical between Backend & Worker; never rotate without re-encryption**)
- `JWT_SECRET` (min 32 chars)
- `CUSTOMER_TOKEN_SECRET` (min 32 chars)
- `PHONE_HASH_PEPPER` (min 16 chars)
- `OPS_LOGIN_PASSCODE` (required when `NODE_ENV=production`)
- `CORS_ORIGIN` (comma-separated allowed frontend URLs, e.g. `https://<app>.vercel.app`)
- `TMS_BASE_URL=https://d2fx6o52qv8n2b.cloudfront.net`
- `TMS_API_KEY`
- `SARVAM_API_KEY` & `SARVAM_MODEL=sarvam-105b`
- `ENABLE_EVAL_ENDPOINTS` (`false` prod, `true` staging/eval)
- Optional cost tracking: `SARVAM_INPUT_COST_PER_MTOK_INR`, `SARVAM_OUTPUT_COST_PER_MTOK_INR`
- Frontend (Vercel **public only**): `VITE_API_BASE_URL=https://<backend>.onrender.com`

## 4. Step-by-Step Hosting Setup
1. **GitHub:** Verify the assignment brief-unlock timestamp, initialize git (`git init -b main`), verify `.gitignore` excludes `.env`, `data/raw/`, `*.zip`, create public repo `dellivery-ndr-rescue`, push `main`.
2. **Render Blueprint (Production):** New → Blueprint → select `dellivery-ndr-rescue` → loads `render.yaml` → fill all `sync: false` secrets → Deploy. `preDeployCommand` runs `npx prisma migrate deploy --schema=prisma/schema.prisma` once.
3. **Render (Staging / Evaluation):** Duplicate backend & DB as a separate isolated service with `ENABLE_EVAL_ENDPOINTS=true` and an isolated sandbox TMS tenant.
   - Eval endpoints: `POST /api/eval/conversations` `{ "awb": "...", "tms_api_key": "..." }` and `POST /api/eval/conversations/:id/messages` `{ "text": "..." }`.
4. **Vercel (Frontend):** Import `dellivery-ndr-rescue` → Root Directory: `frontend` → Framework: Vite → Build: `npm run build` → Output: `dist` → set `VITE_API_BASE_URL` → Deploy.
5. **Post-Deploy Verification:** Confirm `GET https://<backend>.onrender.com/health` returns `200 {"status":"ok"}`, verify `GET https://<backend>.onrender.com/api/eval/conversations` returns `404` on prod and accepts valid requests on staging/eval, then complete `/ops` login smoke test.

## 5. Docker Local Alternative (Note: Docker CLI not installed on this workstation)
Dockerfiles (`backend/Dockerfile`, `worker/Dockerfile`, `frontend/Dockerfile`) are multi-stage Node 22 Alpine / Nginx 1.27 Alpine with non-root `node` runtime users. Build commands for a Docker-enabled host:
```bash
docker build -f backend/Dockerfile -t dellivery-backend .
docker build -f worker/Dockerfile -t dellivery-worker .
docker build -f frontend/Dockerfile --build-arg VITE_API_BASE_URL=http://localhost:3001 -t dellivery-frontend .
```
