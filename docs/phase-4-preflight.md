# Phase 4 Pre-Flight Inspection — Voice AI, Outbound Calling & Compliance

**Date:** 2026-12-25 | **Stage:** Section 1 Pre-Flight (Before Phase 4 code changes)

---

## 1. Existing Voice & Reminder Components Inspected

| Component | Path | Current State / Reuse |
|---|---|---|
| `VoiceCall` model | `prisma/schema.prisma` | `id`, `shipmentId`, `ndrEventId`, `provider`, `providerCallId` (unique), `status` (`VoiceCallStatus`), `attemptNo`, `durationSec`, `outcomeSummary`, `costPaise`, `initiatedAt`, `completedAt`. Reuse and extend additively for `conversationId`, `logicalReminderKey` (unique), `providerSubmitStatus`, `ringingAt`, `answeredAt`, `failureReason`, `languageCode`, `sttDurationSec`, `ttsCharacters`, `costAvailable`. |
| `VoiceCallStatus` enum | `prisma/schema.prisma` | `NOT_REQUIRED`, `QUEUED`, `INITIATED`, `ANSWERED`, `COMPLETED`, `FAILED`, `OPTED_OUT`. Keep all existing values intact! |
| `BrandConfig` model | `prisma/schema.prisma` | Reuse; add optional voice profile & compliance fields (`voiceFallbackEnabled`, `voiceProvider`, `voiceLanguage`, `voiceSpeakerEnglish`, `voiceSpeakerHindi`, `voiceSpeakerTamil`, `voiceAllowedStart`, `voiceAllowedEnd`, `voiceMaxDurationSeconds`, `voiceRecordingEnabled`, `reminderChannel`). Global safety ALWAYS overrides brand config. |
| `CustomerContactAttempt` | `prisma/schema.prisma` | Reuse for unified cross-channel reminder history (`CHAT` vs. `VOICE`) with optional unique `logicalReminderKey`. |
| `reminder.service.ts` | `backend/src/agents/reminder.service.ts` | Uses `PostgresJobQueue` + `dedupeKey: reminder:<id>` + nullable `BrandConfig.reminderDelayMinutes` (`reminderCount <= 1`). Extend channel selection to pick **either** `CHAT` **or** `VOICE` — never both. |
| `conversationOrchestrator.service.ts` | `backend/src/agents/conversationOrchestrator.service.ts` | Reused directly by Voice AI for shared `conversationId`, state machine, confirmation gate, `TmsWriteService`, `OptOutService`, and `ModelUsage`. |
| `voice.routes.ts` | `backend/src/routes/voice.routes.ts` | Currently exposes `GET /calls` and `501` stub `POST /calls`. Extend with Exotel status callback `POST /api/v1/voice/webhooks/exotel`, voice analytics, and safe dispatch. |
| `env.ts` & `.env.example` | `backend/src/config/env.ts` | Already includes `VOICE_PROVIDER=mock`, `VOICE_FALLBACK_ENABLED=false`. Extend with Exotel, Sarvam speech (`saaras:v4`, `bulbul:v4-flash`), calling window, recording flag, and telecom compliance gate variables. |

## 2. Environment & Provider Status

- **PostgreSQL (`dellivery_ndr`):** Connected, 3 migrations applied (`Database schema is up to date!`).
- **`SARVAM_API_KEY`:** Configured (`HAS_SARVAM_KEY=true`).
- **`SARVAM_MODEL`:** `sarvam-105b`.
- **`VOICE_PROVIDER`:** `mock` (default).
- **`VOICE_FALLBACK_ENABLED`:** `false` (default).
- **`EXOTEL_ACCOUNT_SID` / `EXOTEL_API_KEY` / `EXOTEL_API_TOKEN` / `EXOTEL_CALLER_ID`:** Not configured (`false`). **Live Exotel calling remains disabled & unverified.**
- **`TMS_API_KEY`:** Not configured (`HAS_TMS_KEY=false`).

## 3. Compliance Prerequisites (TRAI 1601 Series & Privacy)

1. Dellivery legal entity eligibility & telecom-provider approval must be verified before enabling live Indian outbound calls.
2. Approved **1601-series** (service/transactional) Caller ID must be configured — never fabricate a 1601 ID or dial from a personal number.
3. Calling window (`VOICE_ALLOWED_START`, `VOICE_ALLOWED_END` in `Asia/Kolkata`) must be operationally configured.
4. `VOICE_RECORDING_ENABLED` defaults to `false` (no call audio stored; audio processed in memory only).
5. AI-voice disclosure & privacy notice included in greeting; shipment details withheld until intended recipient is confirmed.

## 4. Phase 3 Live Issues Being Fixed in Phase 4 (Section 12)

1. **Historical date hallucinations** (`2023-12-25`, `2020-01-01`, `2024-01-01`) → add deterministic backend IST relative-date resolver + hard rejection of any LLM-returned date outside `[today_ist, today_ist + 3 days]` or falling on Sunday (never surfaced to customers!).
2. **Devanagari Hindi → Hinglish/Latin drift** → enforce deterministic Unicode script detection overriding drifted `detected_language`/`script` from Sarvam 105B (never converting Devanagari to Latin or Tamil to Roman).

## 5. Missing Packages / Additive Migration Planned

- Install `ws` + `@types/ws` in `backend` for Sarvam Realtime STT WebSocket (`saaras:v4`) and Exotel AgentStream bidirectional WebSocket audio bridge.
- Additive Prisma migration `20261225040000_phase4_voice_ai`:
  - `voice_calls`: add `conversation_id`, `logical_reminder_key` (unique), `provider_submit_status`, `ringing_at`, `answered_at`, `failure_reason`, `language_code`, `stt_duration_sec`, `tts_characters`, `cost_available`, `metadata_sanitized`.
  - `brand_configs`: add optional voice config & `reminder_channel`.
  - `customer_contact_attempts`: add optional unique `logical_reminder_key`.
  - `voice_webhook_events`: durable deduplicated table for Exotel status callbacks (`ringing`, `answered`, `terminal`).
