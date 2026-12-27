# Phase 3 Pre-Flight Inspection — Sarvam 105B Multilingual Agent

**Date:** 2026-12-25 | **Stage:** Section 1 Pre-Flight (Before Phase 3 code changes)

---

## 1. Existing Models & Enums Inspected

| Model | Relevant Existing Fields | Phase 3 Reuse |
|---|---|---|
| `Conversation` | `id`, `ndrEventId` (unique), `tokenHash` (unique), `state`, `controlMode`, `detectedLanguage`, `reminderCount`, `reminderSentAt`, `collectedSlotsJson`, `proposedActionJson`, `lastCustomerMsgAt`, `closedAt` | Reuse directly; add optional `script` and `summaryRedacted` for bounded token-budget context. |
| `Message` | `conversationId`, `externalMsgId`, `direction`, `senderType`, `channel`, `bodyRedacted`, `bodyEnc`, `language`, `metadataJson`, `@@unique([conversationId, externalMsgId])` | Reuse existing unique `(conversationId, externalMsgId)` for idempotent inbound message deduplication! |
| `ConversationOutcome` | `conversationId` (unique), `action` (`OutcomeAction`), `reasonSummary`, `structuredPayloadJson`, `confirmedByCustomer`, `confirmedAt`, `tmsSynced` | Maps directly to all 9 gold actions (`REATTEMPT`, `ADDRESS_UPDATE`, `PREPAID`, `RTO`, `NO_REPLY`, `CLOSE_POLITELY`, `REDIRECT`, `NO_PROMISE`, `OPT_OUT`). |
| `BrandConfig` | `brandCode`, `brandName`, `displayName`, `maxAttempts`, `allowPrepaidSwitch`, `allowAddressUpdate`, `rtoTargetPct`, `policiesJson`, `isActive` | Add optional `brandTone`, `supportedLanguages`, `preferredLanguage`, `greetingStyle`, `conversationStyle`, `reminderDelayMinutes` (**nullable** — no invented client interval!). |
| `ModelUsage` | `conversationId`, `provider`, `model`, `operation`, `inputTokens`, `outputTokens`, `costInr`, `latencyMs`, `piiRedactedVerified` | Add `shipmentId` (optional FK), `totalTokens` (nullable), `success`, `errorCode`, `usageReported` (distinguishes real provider usage vs. API error unavailability). |
| `ConversationState` enum | `CREATED`, `ACTIVE`, `WAITING_CUSTOMER`, `COLLECTING_INFO`, `AWAITING_CONFIRMATION`, `PROCESSING_TMS`, `RESOLVED`, `NEEDS_HUMAN`, `CLOSED`, `OPTED_OUT` | Add `COLLECTING_ADDRESS`, `COLLECTING_SLOT`, `RECONCILING` without removing any existing value. |

## 2. Existing Reusable Service Exports

- `backend/src/config/env.ts` (`getEnv`, `loadEnv`, `resetEnvCache`, `rootEnvPath`)
- `backend/src/integrations/tms/index.ts` (`getTmsClient`, `getTmsRateLimiter`)
- `backend/src/services/tmsWrite.service.ts` (`TmsWriteService`, `canonicalPayloadFingerprint`)
- `backend/src/services/optOut.service.ts` (`OptOutService`)
- `backend/src/services/timeline.service.ts` (`recordTimelineEvent`)
- `backend/src/validators/reattempt.validator.ts` (`validateReattemptRequest`, `getIstDateParts`, `reattemptSlots`)
- `backend/src/utils/crypto.ts` (`encryptPii`, `decryptPii`, `hashPhone`, `hashOpaqueToken`)
- `backend/src/utils/redact.ts` (`redactString`, `redactValue`)
- `backend/src/events/sseHub.ts` (`sseHub`)
- `worker/src/jobs/queue.ts` (`PostgresJobQueue`)

## 3. Environment & Live Prerequisite Check

- **PostgreSQL (`dellivery_ndr`):** Connected; 2 migrations applied (`Database schema is up to date!`).
- **`SARVAM_API_KEY`:** Configured (`HAS_SARVAM_KEY=true`).
- **`SARVAM_MODEL`:** `sarvam-105b` (verified live HTTP `200` on `POST https://api.sarvam.ai/v2/chat/completions` with `api-subscription-key` and `response_format.type = "json_schema"` using synthetic text; returned real `usage` object).
- **`TMS_API_KEY`:** Intentionally unconfigured (`HAS_TMS_KEY=false`); live TMS write-back tests remain documented as unverified against root `.env` key.

## 4. Additive Schema Changes Planned (`20261225030000_phase3_sarvam_agent`)

1. Enum `ConversationState`: add `COLLECTING_ADDRESS`, `COLLECTING_SLOT`, `RECONCILING`.
2. `conversations`: add `script TEXT`, `summary_redacted TEXT`.
3. `brand_configs`: add `brand_tone`, `supported_languages`, `preferred_language`, `greeting_style`, `conversation_style`, `reminder_delay_minutes` (nullable).
4. `model_usage`: add `shipment_id` (FK → `shipments`), `total_tokens` (nullable), `success` (default `true`), `error_code`, `usage_reported` (default `true`).

## 5. Reminder Interval Note

Neither `docs/discovery.md` nor `kickoff_transcript.md` specifies a numeric reminder interval (only: *"One reminder. Then it comes to my team."*). Therefore `BrandConfig.reminderDelayMinutes` is nullable and must be configured operationally before automatic reminder scheduling activates.
