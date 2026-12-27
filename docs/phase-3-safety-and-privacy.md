# Phase 3 — Safety, Privacy & PII Protection

---

## 1. Zero-PII-to-Sarvam Boundary

Before any message is sent to `POST https://api.sarvam.ai/v2/chat/completions`, `sanitizeCustomerTextForLlm()` and `buildSarvamMessages()` strip:
- Customer phone numbers (10-digit & `+91` variants)
- Email addresses
- Bearer/JWT tokens
- Full AWBs / NDR IDs (`DLV...`, `AWB...`, `NDR...`)
- 5–6 digit pincodes
- Potential free-text street addresses / landmarks (replaced with `[CUSTOMER_PROVIDED_ADDRESS_DETAILS_REDACTED_USE_SECURE_FORM]`)
- Customer full names (omitted from safe metadata JSON)

Verified by **intercepted HTTP request payload assertions** in both `tests/agent.sarvam.test.ts` and `tests/agent.db.integration.test.ts` (not log checks alone).

## 2. Encrypted Local Storage

- Inbound & outbound message bodies are encrypted at rest with `AES-256-GCM` (`messages.body_enc`); redacted versions populate `messages.body_redacted`.
- Secure address form submissions are encrypted (`AES-256-GCM`) inside `collectedSlotsJson.secureAddressEncB64` and decrypted only inside the backend immediately before calling `TmsWriteService(ADDRESS_UPDATE)`.

## 3. Deterministic Safety Guardrails (Independent of LLM)

| Rule | Enforcement |
|---|---|
| **`STOP` / opt-out** | `isImmediateStopCommand()` runs **before** Sarvam (English, Hinglish, Hindi, Tamil). Immediately invokes Phase 2 `OptOutService.recordStopOptOut()`, persists permanent `phoneHash` suppression, cancels pending reminders & voice calls, executes idempotent AWB-scoped TMS opt-out, sends at most **1** confirmation. |
| **Abusive customer** | `isLikelyAbusive()` + `decision.abusive_content` trigger calm polite closure (`CLOSE_POLITELY` → `CLOSED`), **zero TMS mutation**. |
| **No discount / refund / free delivery** | `containsBannedPromise()` post-generation regex blocks unauthorized promises across EN/Hinglish/HI/TA and swaps in a safe `no_promise` reply. |
| **Off-topic** | `decision.off_topic` / `redirect` steers gently back to the delivery without mutating TMS. |
| **Human takeover** | `conversation.controlMode === "HUMAN"` halts Sarvam calls immediately (checked both before and after acquiring the advisory lock). |
| **Mandatory confirmation** | `OutcomeExecutorService` runs **only** from `AWAITING_CONFIRMATION` + explicit confirmation (`customer_confirmation === true` or `POST /session/confirm`). |
| **Global overrides BrandConfig** | Brands can disable prepaid/address actions or customize tone/greeting, but can **never** enable refunds, discounts, Sunday deliveries, unserviceable pincodes, or post-`STOP` contact. |
| **Customer API isolation** | `/session/status` & `/session/messages` omit internal shipment UUIDs, AWBs, API keys, system prompts, and raw stack traces. |
| **No secret logging** | `SarvamClient` never logs `api-subscription-key`, prompts, or responses; `ModelUsage` records only redacted metadata and real provider token counts. |
