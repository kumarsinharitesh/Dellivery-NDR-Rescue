# Phase 5 — Operations Console

- **Authentication:** `POST /api/v1/ops/auth/login` issues real JWT signed with `JWT_SECRET` (requires `OPS_LOGIN_PASSCODE` in production). Session stored in `sessionStorage` with zero customer PII.
- **12 Real KPIs (`/ops`):** Total NDR, Customers Contacted (delivered msgs or answered calls only), Active Conversations, Resolved, Reattempts Scheduled, Confirmed Rescued (`DELIVERED` only), RTO Confirmed, Rescue %, Reattempt Success %, Median Resolution Time, Voice Answer Rate, Cost / Rescued Shipment (`Cost unavailable` when provider pricing is unset).
- **NDR Queue (`/ops/ndr`):** Server-side pagination, AWB search, reason/status/payment filters, slide-over Shipment Detail Drawer showing TMS write intents (`idempotencyKey`, status) and full chronological `TimelineEvent` records.
- **Conversations (`/ops/conversations`):** Split-pane redacted transcript viewer (raw prompts hidden).
- **Human Takeover (`/ops/handover`):** Real PostgreSQL `HumanTakeover` workflow — advisory-locked takeover, cancels pending reminders, pauses AI, sends opt-out-gated manual replies, internal notes, Resume AI / Resolve, SSE broadcast.
- **Voice Monitoring (`/ops/voice`):** Distinct status badges (`QUEUED`, `ANSWERED`, `COMPLETED`, `FAILED`, `UNKNOWN_SUBMISSION`, `OPTED_OUT`); **never shows green "Live Voice Active" when compliance gate returns `allowed: false`**.
- **Brand Configuration (`/ops/brands`):** Role-gated (`ops_lead`, `admin`) editing of `BrandConfig` — cannot enable voice recording or override global safety.
- **Analytics (`/ops/analytics`):** Real Recharts bar/pie/line charts (no fabricated series).
- **Settings (`/ops/settings`):** Live health, rate-limiter metrics, Sarvam observability, manual poll/reconcile triggers, and explicit list of known limitations.
