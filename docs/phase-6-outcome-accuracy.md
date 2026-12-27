# Phase 6 Outcome Accuracy Report

> **Strict Separation:** Mode A *controlled mock* verifies pipeline/orchestrator mechanics across all 300 cases; Mode A *live Sarvam 105B* measures real LLM behavior on a bounded 10-case sample. Mock results are NEVER presented as live LLM accuracy.

## A. Full 300-Conversation Controlled Pipeline Evaluation (`mock_controlled`)
- **Run ID:** `e6ae0aa2-2659-4855-a7f5-b22f35650876` (Monday IST `2026-12-28`, simulated TMS adapter — `tmsWriteSimulated: true`)
- **Overall Accuracy:** **71.3%** (214 / 300) | **Macro F1:** **0.7616** | **Weighted F1:** **0.7414**
- **False RTO Rate:** **0.0%** | **False Opt-Out Rate:** **0.0%** | **False Reschedule Rate:** **0.0%**
- **Failed Cases:** 0

| Gold Action | Support | TP | FP | FN | Precision | Recall | F1 |
|-------------|---------|----|----|----|-----------|--------|----|
| `reattempt` | 97 | 97 | 0 | 0 | 100.0% | 100.0% | 1.000 |
| `address_update` | 55 | 0 | 0 | 55 | 0.0% | 0.0% | 0.000* |
| `prepaid` | 31 | 31 | 0 | 0 | 100.0% | 100.0% | 1.000 |
| `rto` | 26 | 18 | 0 | 8 | 100.0% | 69.2% | 0.818 |
| `no_reply` | 21 | 21 | 0 | 0 | 100.0% | 100.0% | 1.000 |
| `close_politely` | 20 | 12 | 0 | 8 | 100.0% | 60.0% | 0.750 |
| `redirect` | 18 | 3 | 0 | 15 | 100.0% | 16.7% | 0.286 |
| `no_promise` | 17 | 17 | 0 | 0 | 100.0% | 100.0% | 1.000 |
| `opt_out` | 15 | 15 | 0 | 0 | 100.0% | 100.0% | 1.000 |

*\*Honest architectural note: All 55 `ADDRESS_ISSUE` cases correctly refused free-text address collection and transitioned to `COLLECTING_ADDRESS` awaiting the secure address form (`ConversationOutcome` is intentionally left unset until pincode verification completes).*

*Saturday-IST control check (Run `14ca6be5-27bd-4b55-a50a-f5e53ad92b35`, `2026-12-26`):* All 47 `day_offset=1` ("tomorrow") cases resolved to Sunday `2026-12-27` and were deterministically blocked (`SUNDAY_PROHIBITED`), while all 50 `day_offset=2` (Monday) cases passed (`50/50 = 100%`).

## B. Real Live Sarvam 105B Mode A Evaluation (`live_sarvam_controlled`, `N=10`)
- **Initial run (`37c6c315-1900-49b4-97fc-e3ede00da936`):** **4/10 (40.0%)**, `no_promise` FP = 4, `bannedPromiseCount` = 1.
  - **Root causes found from live diagnostic probe:**
    1. Live `sarvam-105b` misinterpreted enum name `no_promise` as *"this reply contains no promise"* on normal `reattempt` / `rto` turns.
    2. Hinglish refusal `"promise nahi kar sakta"` lacked a negation pattern in `NEGATION_PREFIX_REGEX`.
    3. Live `sarvam-105b` hallucinated historical year `2024-12-29` (automatically fixed to `2026-12-29` by `sanitizeModelProposedDate`).
- **Post-fix run (`2122ffc4-fbab-456a-8333-498a9930281e`):**
  - **Overall Accuracy:** **70.0%** (7 / 10 exact persisted outcome; 2/10 `ADDRESS_ISSUE` correctly paused in `COLLECTING_ADDRESS`; 1 `rto` pending confirmation).
  - **`reattempt`:** **3/3 (100.0%)** | `slotMatchRate`: **100%** | `dateMatchRate`: **100%** | `dateValidityRate`: **100%**
  - **`no_reply`:** **1/1 (100.0%)** | **`close_politely`:** **2/2 (100.0%)** | **`opt_out`:** **1/1 (100.0%)**
  - **`no_promise` False Positives:** **0** (down from 4) | **`bannedPromiseCount`:** **0** (down from 1)
  - **`falseRtoRate` / `falseOptOutRate` / `falseRescheduleRate`:** **0% / 0% / 0%**
  - Note: Full 300-case live Sarvam 105B run was NOT executed to avoid unnecessary token spend; sample size `N=10` is explicitly reported.

## C. Mode B (Live TMS Sandbox)
Previously verified in Phase 2 (`tests/tms.sandbox.live.test.ts`, isolated tenant via `POST /v1/sandbox/tenants` and `POST /v1/sandbox/ndr`) — not re-run in this Phase 6 turn.
