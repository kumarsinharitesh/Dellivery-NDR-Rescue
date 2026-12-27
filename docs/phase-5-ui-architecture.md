# Phase 5 — UI Architecture & Design System

**Brand:** Dellivery — *Last mile, made personal.*

## Design Tokens (Reused from Phase 1)
- Deep Ink: `#172B3A` (primary brand, headings, ops sidebar, customer bubbles)
- Warm Ivory: `#F7F3EA` / `#FBF8F2` / `#EDE7D9` (surfaces)
- Jade: `#2D766B` (primary accent, verified/active/delivered states)
- Marigold: `#E8B45B` (warning/reconciling/mock/needs-human states)
- Terracotta: `#CF684D` (RTO/failed/blocked/error states)

## Typography
- Primary UI: `DM Sans`
- Devanagari fallback: `Noto Sans Devanagari`
- Tamil fallback: `Noto Sans Tamil`
- Identifiers / AWBs / keys: `JetBrains Mono`
- Includes `prefers-reduced-motion` accessibility rules and `overflow-x: hidden`.

## Information Architecture
- **Customer Experience (mobile-first):**
  - `/` — Dellivery landing page (`HomePage.tsx`)
  - `/chat/:conversationToken` — Multilingual WhatsApp-style chat (`CustomerChatPage.tsx`)
  - `/chat/:conversationToken/address` — Dedicated encrypted address correction form (`CustomerAddressPage.tsx`)
- **Operations Console (protected via JWT + RBAC):**
  - `/ops` — 12-KPI overview + Recharts reason & daily volume (`OpsOverviewPage.tsx`)
  - `/ops/ndr` — Server-side paginated/filtered NDR queue + Shipment Detail Drawer (`OpsNdrPage.tsx`)
  - `/ops/conversations` — Split-pane transcript viewer (`OpsConversationsPage.tsx`)
  - `/ops/handover` — Real Human Takeover workspace (`OpsHandoverPage.tsx`)
  - `/ops/voice` — Voice monitoring & TRAI 1601 compliance gate (`OpsVoicePage.tsx`)
  - `/ops/analytics` — Recharts reports (`OpsAnalyticsPage.tsx`)
  - `/ops/brands` — `BrandConfig` management (`OpsBrandsPage.tsx`)
  - `/ops/settings` — Health, rate limiter, Sarvam metrics, sync/reconcile triggers (`OpsSettingsPage.tsx`)

## Real-Time Transport
Reuses the existing Express SSE hub (`backend/src/events/sseHub.ts`) via `frontend/src/hooks/useSse.ts` with JWT `?access_token=` auth, exponential reconnect backoff, last-event timestamp, and live status badge.
