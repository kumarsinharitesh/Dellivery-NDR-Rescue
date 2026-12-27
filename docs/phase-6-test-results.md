# Phase 6 Test Execution Results

## Summary Matrix

| Suite / Command | Passed | Failed | Notes |
|-----------------|--------|--------|-------|
| `npx prisma validate` | Pass | 0 | 5 migrations up to date |
| `npm run build` | Pass | 0 | `backend`, `worker`, `frontend` built cleanly (note: backend rebuilt after final prompt edit) |
| `npm run typecheck` | Pass | 0 | Strict TS across all 3 workspaces |
| `npm run lint` | Pass | 0 | Zero ESLint errors/warnings |
| `npm test` (Vitest unit, 11 files) | **56** | **0** | Includes new `tests/eval.harness.test.ts` (8 tests) |
| `npm run test:tms:db` | **7** | **0** | Pagination cursor recovery, `UNKNOWN` → `RECONCILING` → `SUCCEEDED`, rate limit |
| `npm run test:agent:db` | **4** | **0** | Address PII isolation, pincode verification, STOP, human takeover |
| `npm run test:voice:db` | **3** | **0** | Single-reminder exclusivity & `UNKNOWN_SUBMISSION` no-redial |
| `npm run test:eval:db` | **3** | **0** | Hidden eval tenant key encryption/isolation, lost-write reconciliation, DB run persistence |
| `node backend/dist/evaluation/cli.js regression` | **8** | **0** | Script lock, historical date rejection, Sunday block, STOP, banned promise, PII redaction |
| `npm run test:e2e` (`phase5-app.spec.ts`) | **3** | **0** | Both backend (`127.0.0.1:3001/health`) and frontend (`127.0.0.1:5173`) auto-started cleanly |
| `npm run test:e2e` (`shells.spec.ts`, pre-Phase-5) | **0** | **1** | Expected mismatch: asserts pre-Phase-5 unauthenticated `"Operations Overview"` on `/ops` (Phase 5 added login screen `"Dellivery NDR Desk"`). Left unmodified to avoid weakening tests. |

**Total Automated Vitest Passing:** **73 / 73** (15 files).
