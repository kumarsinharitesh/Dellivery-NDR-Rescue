# Phase 4 — Telecom Compliance Gate (TRAI 1601 Series)

Live Indian outbound calls are **hard-blocked** by `evaluateVoiceComplianceGate()` unless ALL of the following are explicitly verified and configured:

1. `VOICE_PROVIDER=exotel` (not `mock`).
2. `VOICE_FALLBACK_ENABLED=true`.
3. `VOICE_LEGAL_ENTITY_VERIFIED=true` — Dellivery legal entity eligibility verified for TRAI Phase I logistics/courier **1601 series** transactional/service calls.
4. `VOICE_PROVIDER_APPROVED=true` — telecom provider approval confirmed.
5. `VOICE_CALLER_ID_1601_VERIFIED=true` & `EXOTEL_CALLER_ID` set to the allocated 1601 number (never fabricated or personal).
6. `EXOTEL_ACCOUNT_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN` configured.
7. Public `wss://` (`VOICE_STREAM_PUBLIC_URL`) and `https://` (`VOICE_CALLBACK_PUBLIC_URL`) configured.
8. Calling window (`VOICE_ALLOWED_START`, `VOICE_ALLOWED_END` in `Asia/Kolkata`) operationally configured and current IST time is inside it.

## Privacy & Call Conduct Rules
- Transactional/service delivery updates **only** — zero marketing/promotions.
- `VOICE_RECORDING_ENABLED=false` by default (no call audio stored; processed in memory only).
- Automated voice assistant disclosure in opening greeting.
- Shipment contents, address, pincode, and brand withheld until intended recipient is confirmed.
- Spoken `STOP` immediately triggers permanent phone-hash suppression + AWB-scoped TMS opt-out + call termination.

**Current status in this environment:** `VOICE_PROVIDER=mock`, `allowed: false` (compliance flags & Exotel credentials intentionally unconfigured).
