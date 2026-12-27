# Phase 6 Token Usage & Cost Report

> **Pricing Disclosure:** `SARVAM_INPUT_COST_PER_MTOK_INR` and `SARVAM_OUTPUT_COST_PER_MTOK_INR` are intentionally unset in `.env`. Therefore **INR cost is reported as "Cost unavailable"** — no prices are guessed or fabricated as `₹0`.

## Measured Live Sarvam 105B Usage (`2122ffc4-fbab-456a-8333-498a9930281e`, `N=10`)
- **Cases invoking Sarvam 105B:** 6 (4 handled deterministically with zero LLM tokens: `opt_out`, 2× `close_politely`, 1× `no_reply`)
- **Input tokens:** **9,637** (~1,606 / LLM-invoked conversation)
- **Output tokens:** **1,972** (~329 / LLM-invoked conversation)
- **Total latency:** **8,328 ms** | **Avg latency:** **833 ms / case**
- **Estimated cost (INR):** *Cost unavailable (pricing env vars unset).*

## Measured Controlled Mock Usage (`e6ae0aa2-2659-4855-a7f5-b22f35650876`, `N=300`)
- *Synthetic mock token counters only (270 tokens/turn) — NOT real Sarvam billing usage.*
- **Cases invoking mock client:** 252 / 300 (48 handled deterministically: `opt_out`, `no_reply`, abuse fast-path)
- **Avg pipeline latency (DB + orchestrator):** **29 ms / case** (excluding LLM network time)

## Estimated 300-Conversation Live Projection (Informational Only)
Based on the 6 live LLM-invoked cases above (extrapolated linearly — actual depends on turn count & prompt caching):
- Input tokens ≈ ~405k tokens | Output tokens ≈ ~83k tokens for ~252 LLM-invoked conversations.
- Compare against client target (**≤ ₹10 per rescued shipment**) once official Sarvam 105B per-MTok INR pricing is configured in `.env`.
