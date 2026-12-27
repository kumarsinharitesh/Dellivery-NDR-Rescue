# Phase 3 — Sarvam 105B Agent Architecture

**Model Exclusivity:** `sarvam-105b` via official `POST https://api.sarvam.ai/v2/chat/completions` (`api-subscription-key`). No alternative LLM, proxy, or fallback model is configured or permitted.

---

## 1. Module Architecture

| Module | Path | Responsibility |
|---|---|---|
| Sarvam Schemas | `backend/src/integrations/sarvam/schemas.ts` | Strict `SARVAM_AGENT_DECISION_JSON_SCHEMA` for `response_format`, Zod `agentDecisionSchema`, explicit `GOLD_TO_PRISMA_OUTCOME` and `OUTCOME_TO_TMS_ACTION` maps. |
| Sarvam Client | `backend/src/integrations/sarvam/client.ts` | Bearerless `api-subscription-key` auth, enforces `model === "sarvam-105b"`, timeout, bounded retries on 429/5xx/malformed JSON, usage extraction, zero prompt/key logging. |
| Language Detection | `backend/src/agents/languageDetection.service.ts` | Script-aware detection prioritizing actual customer text (`english`/latin, `hinglish`/latin, `hindi`/devanagari, `tamil`/tamil) over stale TMS hints. |
| Safety Layer | `backend/src/agents/conversationSafety.service.ts` | Deterministic `STOP` bypass, PII detection/redaction pre-Sarvam, abuse detection, banned discount/refund/free-delivery filter, safe localized policy replies. |
| State Machine | `backend/src/agents/conversationState.service.ts` | Deterministic transition validation across all 13 `ConversationState` values (including `COLLECTING_ADDRESS`, `COLLECTING_SLOT`, `RECONCILING`). |
| Prompt Builder | `backend/src/agents/promptBuilder.service.ts` | Builds bounded-window (`6` recent redacted turns) PII-free context containing `today_ist`, `allowed_reattempt_dates_ist`, `brand_tone`, `allowed_actions`. |
| Model Usage | `backend/src/agents/modelUsage.service.ts` | Persists real provider-reported token counts into `model_usage` (`usageReported: false` on API failures); never fabricates estimated counts. |
| Reminder Scheduler | `backend/src/agents/reminder.service.ts` | Schedules **at most 1** reminder per conversation via `PostgresJobQueue` (`dedupeKey: reminder:<id>`) only when `BrandConfig.reminderDelayMinutes` is configured. |
| Outcome Executor | `backend/src/agents/outcomeExecutor.service.ts` | Enforces takeover, opt-out, brand policy, IST/Sunday rules, and pincode checks; delegates **all** mutations to Phase 2 `TmsWriteService`. |
| Orchestrator | `backend/src/agents/conversationOrchestrator.service.ts` | Serializes turns via `pg_advisory_xact_lock`, deduplicates via `(conversationId, externalMsgId)`, executes 26-step orchestration order, emits SSE events. |
| API Controller | `backend/src/controllers/conversationAgent.controller.ts` | Customer-scoped endpoints (`/session/me`, `/status`, `/messages`, `/address`, `/confirm`), ops `/start`, and `/ops/agent/metrics`. |

## 2. Explicit Outcome Mapping

| Gold / Model Action | Prisma `OutcomeAction` | `TmsActionType` |
|---|---|---|
| `reattempt` | `REATTEMPT` | `REATTEMPT` |
| `address_update` | `ADDRESS_UPDATE` | `ADDRESS_UPDATE` |
| `prepaid` | `PREPAID` | `PREPAID_LINK` (`POST /v1/shipments/{awb}/payment-mode {"mode":"prepaid"}`) |
| `rto` | `RTO` | `RTO` |
| `opt_out` | `OPT_OUT` | `OPT_OUT` (plus permanent local `phoneHash` suppression) |
| `no_reply` | `NO_REPLY` | `null` |
| `close_politely` | `CLOSE_POLITELY` | `null` |
| `redirect` | `REDIRECT` | `null` |
| `no_promise` | `NO_PROMISE` | `null` |

## 3. Additive Database Migration (`20261225030000_phase3_sarvam_agent`)

- Enum `ConversationState`: added `COLLECTING_ADDRESS`, `COLLECTING_SLOT`, `RECONCILING`.
- `conversations`: added `script`, `summary_redacted`.
- `brand_configs`: added `brand_tone`, `supported_languages`, `preferred_language`, `greeting_style`, `conversation_style`, `reminder_delay_minutes` (nullable — no invented client interval).
- `model_usage`: added `shipment_id` (FK), `total_tokens`, `success`, `error_code`, `usage_reported`.

## 4. Known Phase 2 Limitations Preserved

1. Public internet inbound `ndr.created` webhook delivery remains unverified against a public HTTPS URL.
2. No HMAC webhook signing header is documented by the TMS sandbox.
3. Root `.env` `TMS_API_KEY` remains intentionally unconfigured until set by the operator.
