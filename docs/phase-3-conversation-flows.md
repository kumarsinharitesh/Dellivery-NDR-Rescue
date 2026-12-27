# Phase 3 — Conversation Flows & State Machine

---

## 1. Five NDR-Specific Flows

### Flow A — `CUSTOMER_NOT_REACHABLE`
1. Initial greeting explains delivery could not be completed (`WAITING_CUSTOMER`).
2. Captures desired date + slot (`COLLECTING_SLOT`).
3. Backend validates date/slot via `validateReattemptRequest()` (`Asia/Kolkata`, `today` to `+3 days`, **no Sunday**, `morning`/`afternoon`/`evening`).
4. Stages proposal (`AWAITING_CONFIRMATION`); asks for explicit confirmation.
5. On explicit confirmation (`customer_confirmation === true` or `POST /session/confirm`), transitions `PROCESSING_TMS` → calls Phase 2 `TmsWriteService` → `RESOLVED` (or `RECONCILING` on `UNKNOWN`, `NEEDS_HUMAN` on failure).

### Flow B — `ADDRESS_ISSUE`
1. Free-text messages containing address cues or pincodes are redacted **before** Sarvam 105B sees them.
2. Orchestrator transitions to `COLLECTING_ADDRESS` and directs customer to the **secure address form** (`POST /api/v1/conversations/session/address`).
3. Backend encrypts address (`AES-256-GCM`) locally and validates pincode via `TmsClient.checkPincode()`.
4. Invalid/unserviceable pincodes return `422` and stay in `COLLECTING_ADDRESS` (no TMS write).
5. Valid serviceable pincodes transition to `AWAITING_CONFIRMATION`.
6. On explicit confirmation, `OutcomeExecutorService` re-verifies pincode and invokes `TmsWriteService(ADDRESS_UPDATE)`.

### Flow C — `FUTURE_DELIVERY_REQUESTED`
Same authoritative IST date/slot flow as Flow A — rejects Sundays, past dates, and dates > +3 days ahead even if Sarvam suggests a hallucinated/invalid date.

### Flow D — `CUSTOMER_REFUSED`
1. Politely acknowledges refusal and clarifies intent (never marks RTO immediately on a single hesitant or "never ordered" statement).
2. Never marks RTO for angry/abusive frustration.
3. Once customer explicitly confirms cancellation/refusal, stages `RTO` (`AWAITING_CONFIRMATION`).
4. On confirmation, executes `TmsWriteService(RTO)`.

### Flow E — `COD_NOT_READY`
1. Offers online prepaid conversion politely (zero discount promises).
2. Stages `PREPAID_LINK` (`AWAITING_CONFIRMATION`).
3. On confirmation, calls `POST /v1/shipments/{awb}/payment-mode {"mode":"prepaid"}` via `TmsWriteService`.
4. Surfaces `payment_link` **only** if returned verbatim by the real TMS response; clearly states payment is **pending**, not completed.

---

## 2. Conversation State Transitions

Allowed transitions are enforced deterministically by `conversationState.service.ts`:
- `CREATED` → `ACTIVE | OPTED_OUT | NEEDS_HUMAN | CLOSED`
- `ACTIVE` → `WAITING_CUSTOMER | COLLECTING_INFO | COLLECTING_ADDRESS | COLLECTING_SLOT | AWAITING_CONFIRMATION | NEEDS_HUMAN | CLOSED | OPTED_OUT`
- `COLLECTING_ADDRESS` → `COLLECTING_ADDRESS | AWAITING_CONFIRMATION | NEEDS_HUMAN | CLOSED | OPTED_OUT`
- `COLLECTING_SLOT` → `COLLECTING_SLOT | AWAITING_CONFIRMATION | NEEDS_HUMAN | CLOSED | OPTED_OUT`
- `AWAITING_CONFIRMATION` → `COLLECTING_INFO | COLLECTING_ADDRESS | COLLECTING_SLOT | PROCESSING_TMS | NEEDS_HUMAN | CLOSED | OPTED_OUT`
- `PROCESSING_TMS` → `RECONCILING | RESOLVED | NEEDS_HUMAN | OPTED_OUT`
- `RECONCILING` → `RESOLVED | NEEDS_HUMAN | OPTED_OUT`
- Terminal states: `RESOLVED`, `CLOSED`, `OPTED_OUT`.

---

## 3. Single-Reminder Policy (`no_reply`)

- Enforced via `BackgroundJob` (`dedupeKey: reminder:<conversationId>`) and `Conversation.reminderCount <= 1`.
- Cancelled immediately upon customer reply, `STOP`, or active human takeover.
- `BrandConfig.reminderDelayMinutes` is **nullable** — scheduling is skipped until operationally configured (no invented client interval).
- Voice fallback calls are **out of scope for Phase 3** (Phase 4).
