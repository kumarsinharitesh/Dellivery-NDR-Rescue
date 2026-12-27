# Phase 5 Pre-Flight Inspection — Customer Experience & Operations Console

**Date:** 2026-12-25 | **Stage:** Section 1 Pre-Flight

---

## 1. Existing Frontend Components Inspected
- `frontend/src/styles/index.css` & `tailwind.config.js`: design tokens (`#172B3A`, `#F7F3EA`, `#2D766B`, `#E8B45B`, `#CF684D`) already configured.
- `frontend/src/components/ui/`: `Button.tsx`, `FormControls.tsx` (`Field`, `Input`, `Textarea`, `Select`, `DatePicker`), `Surface.tsx` (`Card`, `Badge`, `Skeleton`, `ErrorState`, `Dialog`).
- `frontend/src/layouts/`: `CustomerLayout.tsx`, `OpsLayout.tsx`.
- `frontend/src/context/ToastContext.tsx`, `frontend/src/hooks/useHealth.ts`, `frontend/src/hooks/useSse.ts`, `frontend/src/services/api.ts`.
- `frontend/src/pages/`: `HomePage.tsx`, `CustomerChatPage.tsx`, `OpsShellPage.tsx` (Phase 1 foundation shells).

## 2. Existing Backend APIs Reused
- Health: `GET /health`, `GET /api/v1/health`
- Customer session: `GET /api/v1/conversations/session/me`, `/status`, `/messages`; `POST /messages`, `/address`, `/confirm`
- Ops & metrics: `GET /api/v1/ops/overview`, `/stream` (SSE), `/agent/metrics`, `/tms/metrics`, `/tms/writes`, `/tms/pincode/:pincode`; `POST /tms/sync`, `/tms/reconcile`
- Resources: `GET /api/v1/shipments`, `/shipments/:id`, `/ndr`, `/ndr/:id`, `/conversations`, `/conversations/:id`, `/analytics/summary`, `/voice/calls`, `/voice/compliance`, `/voice/analytics`

## 3. Gaps / Real Backend APIs Added in Phase 5 (No New Migrations Needed!)
1. **Ops Auth Login (`POST /api/v1/ops/auth/login`)**: issues real JWT signed with `JWT_SECRET` for ops roles (`ops_agent`, `ops_lead`, `admin`) — no hardcoded production password bypass.
2. **Human Takeover Service (`backend/src/services/humanTakeover.service.ts`)**: replaces Phase 1 `501` stub with real atomic PostgreSQL takeover, pause AI, manual message (opt-out gated & encrypted), internal notes, release/resume AI, and resolve/close + SSE broadcast.
3. **Handover Queue (`GET /api/v1/ops/handover`)**: lists `NEEDS_HUMAN` conversations, `UNKNOWN` TMS writes, and active takeovers.
4. **Expanded Ops Overview & Analytics**: computes all 12 real KPIs + Recharts datasets from PostgreSQL with `from`/`to`/`brand` filtering; reports `costPerRescuedInr: null` when provider pricing is unconfigured.
5. **Server-side NDR Search & Filtering**: adds `search` (AWB), `brand`, `language`, `paymentMode`, `controlMode`, `from`, `to` filters + stable sort to `GET /api/v1/ndr`.
6. **Brand Config API (`GET /api/v1/ops/brands`, `PATCH /api/v1/ops/brands/:id`)**: real Zod-validated updates persisting to `BrandConfig` (cannot override global safety/compliance).
7. **Customer Session Hardening**: `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, backend `availableDatesIst` in `/session/status`, and `PATCH /session/language`.
8. **SSE Auth Query Param**: allows browser `EventSource` to pass `?access_token=<jwt>` validated strictly with `JWT_SECRET`.

## 4. Existing Database Schema
All 14 core entities + Phase 2–4 tables already support Phase 5 completely; **zero new Prisma migrations required**.
