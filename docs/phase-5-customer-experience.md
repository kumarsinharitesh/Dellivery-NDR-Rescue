# Phase 5 — Customer Experience

## Key Screens
1. **Landing (`/`)**: Dellivery wordmark, privacy reassurance, live `/health` status, entry to customer assistance and operations console.
2. **Delivery Support Chat (`/chat/:conversationToken`)**:
   - Displays **permitted fields only** (brand, city, COD amount, delivery status, customer-friendly NDR reason) — zero internal UUIDs, AWBs, prompts, or raw errors.
   - Supports **English, Hinglish (Roman), Hindi (Devanagari), Tamil (Tamil script)** with persistent language selector (`PATCH /session/language`).
   - Backend-supplied `availableDatesIst` date/slot picker (no Sundays; never hardcoded client-side).
   - Reason-specific quick replies for all 5 NDR failure modes.
   - Inline confirmation card (`Confirm` / `Change details`) — opening the card never submits a TMS mutation.
   - Honest `RECONCILING` state (never claims success before TMS confirms) and `PREPAID_PENDING` distinction.
   - Privacy headers: `Cache-Control: no-store, max-age=0`, `Referrer-Policy: no-referrer`, React text escaping (XSS-safe), no PII stored in `localStorage`/`sessionStorage`.
3. **Secure Address Form (`/chat/:conversationToken/address`)**:
   - Collects house/street, landmark, city, and 6-digit pincode directly over HTTPS to backend AES-256-GCM storage.
   - Validates serviceability via `GET /v1/pincodes/{pincode}` and displays inline invalid/unserviceable errors.
   - Returns to chat for explicit confirmation; address and pincode never enter Sarvam 105B.
