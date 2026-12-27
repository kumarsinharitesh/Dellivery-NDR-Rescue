# Phase 6 Dataset Validation Report

All checks executed read-only against the untouched pilot pack (`data/raw/` is gitignored and never modified or committed).

## File Integrity
| File | Records | SHA-256 Prefix | Malformed Lines | Duplicate IDs | Valid |
|------|---------|----------------|-----------------|---------------|-------|
| `data/raw/ndr_events.jsonl` | 2,000 | `3840b37a3be173c8` | 0 | 0 | Yes |
| `data/raw/sample_conversations.jsonl` | 300 | `1680220df6d1a074` | 0 | 0 | Yes |

## NDR Events (`2,000` records)
- **Reason Codes:** `CUSTOMER_NOT_REACHABLE`: 757, `ADDRESS_ISSUE`: 462, `FUTURE_DELIVERY_REQUESTED`: 270, `CUSTOMER_REFUSED`: 266, `COD_NOT_READY`: 245.
- **Payment Mode:** `COD`: 2,000 (100%).
- **Attempt Numbers:** `1`: 985, `2`: 1,015.
- **Preferred Language:** `hi`: 675, `en`: 452, `ta`: 260, `null`: 613 (30.65%). Note: `"hinglish"` never appears in TMS `preferred_language`.
- **Brands (10):** The Souled Store (232), Bombay Shaving Co (215), boAt (201), Lenskart Lite (201), Sugar Cosmetics (200), Snitch (199), Wakefit (198), Bewakoof (196), Plum (194), Mamaearth (164).
- **Quality Findings:** 0 invalid timestamps, 401 Sunday IST delivery attempts (`2026-12-13`), 0 non-10-digit phones, 0 non-6-digit pincodes, 0 invalid COD amounts.

## Sample Conversations (`300` records)
- **Languages:** `en`: 94, `hinglish`: 88, `hi`: 69, `ta`: 49.
- **Reason Codes:** `CUSTOMER_NOT_REACHABLE`: 101, `ADDRESS_ISSUE`: 70, `FUTURE_DELIVERY_REQUESTED`: 47, `CUSTOMER_REFUSED`: 45, `COD_NOT_READY`: 37.
- **Gold Actions:** `reattempt`: 97, `address_update`: 55, `prepaid`: 31, `rto`: 26, `no_reply`: 21, `close_politely`: 20, `redirect`: 18, `no_promise`: 17, `opt_out`: 15.
- **Empty `customer_turns`:** 21 (100% `no_reply`).
- **Address Edge Cases:** 11 `must_reject_pincode` five-digit strings (`"11001"`: 2, `"22601"`: 1, `"40002"`: 5, `"41102"`: 1, `"64101"`: 1, `"80001"`: 1); 44 `null`.
- **Reattempt Annotations:** `day_offset`: `1` (47), `2` (50); `slot`: `morning` (26), `afternoon` (37), `evening` (34).
- **Brands Covered:** Bewakoof, Mamaearth, Plum, Snitch, boAt (5 of 10).
- **Missing / Unexpected:** 0 missing IDs, 0 missing language/reason/gold, 0 unexpected labels, 0 non-string turns.
