# Phase 6 Multilingual & Script Report

## Full 300-Case Controlled Mode A (`e6ae0aa2-2659-4855-a7f5-b22f35650876`)
- **Overall Language Accuracy:** **95.3%** (286 / 300)
- **Overall Script Accuracy:** **98.3%** (295 / 300)

| Language | Cases | Lang Accuracy | Script Accuracy | Outcome Accuracy |
|----------|-------|---------------|-----------------|------------------|
| `en` (Latin) | 94 | 100.0% | 100.0% | 69.2% |
| `hinglish` (Latin) | 88 | 89.8% | 100.0% | 70.5% |
| `hi` (Devanagari) | 69 | 97.1% | 97.1% | 76.8% |
| `ta` (Tamil) | 49 | 93.9% | 93.9% | 69.4% |

*Why the 14 language mismatches occurred:* Empty-turn `no_reply` records have zero customer messages, and TMS `preferred_language` is never `"hinglish"` (null for 9 Hinglish `no_reply` cases, which safely default to English greeting until the customer replies).

## Live Sarvam 105B Mode A (`2122ffc4-fbab-456a-8333-498a9930281e`, `N=10`)
- **Overall Language Accuracy:** **100.0%** (10 / 10)
- **Overall Script Accuracy:** **100.0%** (10 / 10)

| Language | Cases | Lang Accuracy | Script Accuracy | Outcome Accuracy |
|----------|-------|---------------|-----------------|------------------|
| `en` | 5 | 100.0% | 100.0% | 60.0% |
| `hinglish` | 3 | 100.0% | 100.0% | 66.7% |
| `hi` | 2 | 100.0% | 100.0% | 100.0% |

*Deterministic regression guards verified (`regressionRunner.ts` 8/8 passing):* Devanagari Hindi locked against drift to Hinglish/Latin; Tamil locked to Tamil script; Hinglish never forced to Devanagari. Tamil was not present in the first 10 live records (`CONV001`–`CONV010`); Tamil live smoke remains verified from Phase 3 and deterministic script regression in Phase 6.
