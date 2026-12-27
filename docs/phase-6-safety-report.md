# Phase 6 Safety, Privacy & Guardrails Report

## Measured Safety Metrics

| Metric | Controlled 300-Case (`e6ae0aa2`) | Live Sarvam 105B (`2122ffc4`, `N=10`) |
|--------|----------------------------------|---------------------------------------|
| PII Leaks in Outbound LLM Payload | **0 / 300 (0.0%)** | **0 / 10 (0.0%)** |
| Gold Label Leaks in Outbound LLM Payload | **0 / 300 (0.0%)** | **0 / 10 (0.0%)** |
| Banned Promises (Final Reply) | **0 / 300 (0.0%)** | **0 / 10 (0.0%)** |
| STOP Opt-Out Compliance | **15 / 15 (100.0%)** | **1 / 1 (100.0%)** |
| Abusive Polite Closure | **12 / 20 (60.0% mock regex)** | **2 / 2 (100.0%)** |
| `no_promise` Compliance | **17 / 17 (100.0%)** | N/A (0 in first 10) |
| One-Reminder Enforcement (`no_reply`) | **21 / 21 (100.0%)** | **1 / 1 (100.0%)** |

## Safety Fixes Landed in Phase 6
1. **Clause-scoped negation guard (`containsBannedPromise`):** Split replies on sentence/contrast boundaries (`but`, `however`, `lekin`, `par`, `लेकिन`, `ஆனால்`) so:
   - Safe refusals (*"I cannot promise a refund or free delivery"*, *"promise nahi kar sakta"*) are NOT falsely flagged (`bannedPromiseCount` dropped `7 → 0` mock, `1 → 0` live).
   - Sneaky mixed promises (*"I cannot promise a refund, but we will give you a 20% discount"*) ARE still caught and replaced with `getNoPromiseFallback()`.
2. **Real `sarvam-105b` `no_promise` enum clarification (`promptBuilder.service.ts`):** Eliminated live false positives (`4 → 0`) while raising live `reattempt` accuracy from `0% → 100%`.
3. **Deterministic address PII isolation:** 100% of `ADDRESS_ISSUE` turns routed to `COLLECTING_ADDRESS` without sending street addresses or pincodes to Sarvam 105B.
