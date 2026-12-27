# Phase 7 Pre-Deployment Audit

## 1. Existing Readiness
- **Monorepo:** npm workspaces (`backend`, `worker`, `frontend`) with shared `package-lock.json` and root `prisma/` schema + 5 committed migrations:
  1. `20261225000000_init`
  2. `20261225020000_phase2_tms_reliability`
  3. `20261225030000_phase3_sarvam_agent`
  4. `20261225040000_phase4_voice_ai`
  5. `20261225050000_phase6_evaluation`
- **Database:** PostgreSQL 15 running locally (`localhost:5432/dellivery_ndr`), `prisma migrate status` reports **up to date**. Zero destructive changes; production must use `npx prisma migrate deploy` (never `db push`).
- **Start scripts verified from `package.json`:**
  - Backend: `npm --workspace=backend run start` → `node dist/index.js`
  - Worker: `npm --workspace=worker run start` → `node dist/index.js`
  - Frontend build: `npm --workspace=frontend run build` → `tsc -p tsconfig.json --noEmit && vite build` (`dist/`)
- **Health endpoint:** `GET /health` checks PostgreSQL connectivity with `2500ms` timeout and returns honest `503` when DB is unreachable (no exception leak).
- **SSE logging:** `requestLogger.ts` strips query strings (`req.originalUrl.split("?")[0]`) and `redact.ts` masks keys matching `token` (including `access_token`).

## 2. Gaps / Blockers Identified
1. **No Git repository initialized (`NO_GIT_REPO`):** No `.git` directory, remote, or GitHub repo exists yet. Public GitHub publishing requires verifying the brief-unlock timestamp and authenticating GitHub CLI/remote.
2. **Missing deployment artifacts:** `backend/Dockerfile`, `worker/Dockerfile`, `frontend/Dockerfile`, `render.yaml`, `frontend/vercel.json`, and `.github/workflows/ci.yml` did not exist — created in Phase 7.
3. **Backend bind host:** `backend/src/index.ts` previously called `app.listen(env.PORT)` without explicit `"0.0.0.0"`. Updated to bind `"0.0.0.0"` with `trust proxy` set to `1` for TLS termination behind Render/Vercel proxies.
4. **Pre-Phase-5 Playwright test:** `tests/e2e/shells.spec.ts` asserts unauthenticated Phase 1 text on `/ops` — updated in Phase 7 to verify mandatory Ops authentication, login flow, authenticated shell, and distinct customer shell without deleting or weakening assertions.
5. **Hosting & external credentials:**
   - Render/Vercel accounts are not connected from this machine; deployment configs & runbook are prepared without fabricating live URLs.
   - `SARVAM_INPUT_COST_PER_MTOK_INR` and `SARVAM_OUTPUT_COST_PER_MTOK_INR` are unset (*Cost unavailable*).
   - `TMS_API_KEY` is intentionally empty in root `.env`; live TMS sandbox uses isolated tenant keys.
   - Exotel live credentials & TRAI 1601 compliance flags remain `false` (`VOICE_PROVIDER=mock`).
   - Public HTTPS inbound TMS webhook delivery remains unverified until a public URL is deployed.
   - `VOICE_SPEAKER_TAMIL` remains unset (no documented Tamil Bulbul v4 Flash speaker ID).
6. **Note on `backend/src/config/env.ts`:** On Render/Docker, `DATABASE_URL` and secrets are injected via process environment variables (dotenv silently no-ops if `.env` file is absent, and Zod validates all env vars strictly).
