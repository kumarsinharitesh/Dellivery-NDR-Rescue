# Phase 4 — Exotel Telephony Integration

- **Base URL:** `https://api.in.exotel.com` (India region; Twilio is NOT default due to `+91` DNO caller-ID restrictions).
- **Endpoint:** `POST /v1/Accounts/{AccountSid}/Calls/connect.json`
- **Auth:** HTTP Basic (`EXOTEL_API_KEY` : `EXOTEL_API_TOKEN`).
- **Required fields:** `From` (E.164 decrypted just-in-time, never logged), `CallerId`, `StreamUrl` (`wss://...`), `StreamType=bidirectional`.
- **Defaults:** `Record=false`, `TimeLimit=VOICE_MAX_DURATION_SECONDS` (180s), `StatusCallback` (`answered`, `terminal`).
- **Accepted vs. Answered:** HTTP `200`/`202` with `Status=queued` means **accepted/queued**, NOT answered. Real call state updates arrive via `POST /api/v1/voice/webhooks/exotel`.
- **Lost submission:** Network timeout / `5xx` / missing Call SID → `UNKNOWN_SUBMISSION` (never redials blindly).
- **AgentStream protocol:** Handles `connected`, `start` (reads actual `start.media_format.sample_rate`), `media` (base64 PCM → STT), `dtmf`, `stop`. Outbound frames chunked at 320 bytes (20ms @ 8kHz) with `mark` completion and `clear` barge-in cancellation.
- **Public deployment requirement:** Exotel requires publicly reachable `wss://` (`VOICE_STREAM_PUBLIC_URL`) and `https://` (`VOICE_CALLBACK_PUBLIC_URL`); localhost alone is insufficient.
- **Live status:** **Unverified** — Exotel credentials, approved 1601 caller ID, and public WSS endpoint are not configured in this environment (`VOICE_PROVIDER=mock`).
