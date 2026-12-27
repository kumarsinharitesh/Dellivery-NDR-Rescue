# Phase 7 Production Security Report

## 1. Control Checklist
| Control | Status | Evidence |
|---------|--------|----------|
| TLS & proxy headers | Ready | `app.set("trust proxy", 1)` + `helmet()` + Render/Vercel managed TLS |
| Passwordless / secretless client bundle | Verified | Only `VITE_API_BASE_URL` read in `frontend/src/services/api.ts`; zero `VITE_*` secrets |
| JWT & RBAC | Verified | `requireOpsAuth`, `requireOpsRole` enforce `ops_agent` / `ops_lead` / `admin`; `OPS_LOGIN_PASSCODE` mandatory in `production` |
| Customer token scoping | Verified | `requireCustomerToken` validates `scope: "customer_chat"` signed with distinct `CUSTOMER_TOKEN_SECRET` |
| Customer privacy headers | Verified | `Cache-Control: no-store` and `Referrer-Policy: no-referrer` on `/api/v1/conversations/session/*`, `/api/eval/*`, and Vercel `/chat/*` |
| SSE `access_token` log redaction | Verified | `requestLogger.ts` strips query strings (`originalUrl.split("?")[0]`); `redact.ts` masks any key matching `token` |
| PII encryption at rest | Verified | AES-256-GCM (`encryptPii`/`decryptPii`) for customer phone, name, address, message body, `tms_key_enc` |
| Phone-hash opt-out suppression | Verified | HMAC-SHA256 keyed by `PHONE_HASH_PEPPER` (or HMAC-derived fallback from `APP_ENCRYPTION_KEY`) |
| LLM PII & gold-label isolation | Verified | `sanitizeCustomerTextForLlm` + `auditLlmPayloadForLeaks` — **0** PII/gold leaks across 300 mock & 10 live cases |
| Hidden eval endpoint gating | Verified | `/api/eval/*` returns HTTP `404` when `ENABLE_EVAL_ENDPOINTS=false`; per-conversation encrypted tenant key, fixed `TMS_BASE_URL` |
| TMS credential & SSRF protection | Verified | Fixed `env.TMS_BASE_URL`; zero fallback to root `TMS_API_KEY` on `/api/eval/*` |
| Secret scan | Verified | 0 hardcoded keys, JWTs, private keys, or non-local DB URLs found across repo files |
| `.gitignore` / Git history | Verified | No `.git` repo exists yet (`NO_GIT_REPO`); `data/raw/`, `.env`, `*.zip`, `*.sql`, `logs/` are gitignored |
| CORS | Verified | Explicit allowlist from `CORS_ORIGIN` (comma-separated origins) |
| Rate limiting | Verified | Express `apiRateLimiter` + `webhookRateLimiter` + shared PostgreSQL `PostgresTmsRateLimiter` (24 req/min conservative) |
| Voice recording & compliance | Verified | `VOICE_RECORDING_ENABLED=false`, `VOICE_PROVIDER=mock`, TRAI 1601 flags all `false` |

## 2. Dependency Audit (`npm audit --audit-level=high`)
Total advisories reported: **10** (2 moderate, 6 high, 2 critical). **No breaking major upgrades were applied blindly.**

| Package | Severity | Scope | Fix Path | Risk Note |
|---------|----------|-------|----------|-----------|
| `tinypool`, `@vitest/mocker`, `vitest` | Critical / Moderate | Dev/test only (`vitest@3`) | `vitest@5` (breaking) | Not shipped in runtime Docker images (`--omit=dev`) |
| `deepmerge-ts`, `effect` (`@prisma/config`) | High | Prisma CLI transitive | `npm audit fix` | CLI/build-time config parsing, not runtime Express traffic |
| `react-router` / `react-router-dom` | High | Frontend SPA (`v6`) | `react-router-dom@7` (breaking) | Open-redirect/SSR/ReDoS advisories; SPA uses client-side routing with no SSR hydration. Plan scheduled v7 upgrade post-submission. |
| `zod` | High | Runtime validation (`v3`) | `zod@4` (breaking) | Oversized-collection memory advisory; Express caps JSON body at `1mb` and schemas bound array lengths. Plan scheduled v4 migration post-submission. |

## 3. Known Security Limitations
- TMS sandbox webhooks do not document an HMAC signing header; mitigation uses an unguessable URL token (`TMS_WEBHOOK_TOKEN`), Zod validation, deduplication, and rate limiting.
- `OPS_LOGIN_PASSCODE` must be set to a strong secret before setting `NODE_ENV=production` (single-passcode ops login; enterprise SSO/OIDC recommended for multi-tenant production).
- Public HTTPS inbound webhook push remains unverified until a hosted backend URL is deployed.
