# Pilot Pack Data Analysis — `dellivery_pack_v1.1`

**Source files inspected (100% of records, zero truncation):**
- `data/raw/ndr_events.jsonl` — **2,000** records (0 malformed JSON lines)
- `data/raw/sample_conversations.jsonl` — **300** records (0 malformed JSON lines)

> **Privacy & Repo Safety:** `data/raw/` is excluded via `.gitignore`. No real customer names, phone numbers, or street addresses from `ndr_events.jsonl` are reproduced here. Example utterances below come solely from the synthetic evaluation templates in `sample_conversations.jsonl`.

---

## 1. NDR Events Analysis (`ndr_events.jsonl`, N = 2,000)

### 1.1 Schema & Field Completeness

| Field Name (preserved verbatim) | Type | Present | Missing / Null | Notes |
|---|---|---|---|---|
| `ndr_id` | `str` | 2,000 | 0 | Unique (`NDRSAMPLE00001`–`NDRSAMPLE02000`; sandbox tenant uses custom prefix) |
| `awb` | `str` | 2,000 | 0 | Unique (`DLVSAMPLE100000`–`DLVSAMPLE101999`) |
| `brand` | `str` | 2,000 | 0 | 10 D2C brands |
| `reason_code` | `str` | 2,000 | 0 | 5 valid enum codes |
| `courier_remark` | `str` | 2,000 | 0 | 8 distinct strings, strictly mapping to `reason_code` |
| `attempt_no` | `int` | 2,000 | 0 | Values `1` or `2` only |
| `attempted_at` | `str` (ISO-8601 UTC) | 2,000 | 0 | All valid UTC timestamps (`Z` suffix) |
| `payment_mode` | `str` | 2,000 | 0 | 100% `COD` |
| `cod_amount` | `int` | 2,000 | 0 | ₹199–₹1,649 (30 distinct values in ₹50 steps; mean ₹926.25, median ₹899) |
| `customer.name` | `str` | 2,000 | 0 | 192 unique names (synthetic repetition across 2,000 events) |
| `customer.phone` | `str` | 2,000 | 0 | 2,000 unique, **10-digit strings without `+91` prefix** |
| `customer.preferred_language` | `str \| null` | 1,387 | **613 (30.65%)** | Only field with nulls; never contains `"hinglish"` |
| `address.line1` | `str` | 2,000 | 0 | 1,404 unique strings; 2 duplicate `(line1, pincode)` pairs |
| `address.city` | `str` | 2,000 | 0 | 10 Indian cities |
| `address.pincode` | `str` | 2,000 | 0 | All valid 6-digit strings; 790 unique pincodes |
| `items` | `list[dict]` | 2,000 | 0 | Always length 1; keys: `sku` (1,785 unique), `name` (7 types), `qty` (always `1`) |

### 1.2 NDR Reason Code Distribution (Verified vs. Expected)

| `reason_code` | Count | % | Expected | Match? | `courier_remark` Breakdown |
|---|---:|---:|---:|---|---|
| `CUSTOMER_NOT_REACHABLE` | **757** | 37.85% | 757 | Exact | Phone switched off, no answer at door (757) |
| `ADDRESS_ISSUE` | **462** | 23.10% | 462 | Exact | Pincode mismatch (176), House number missing (151), Landmark needed (135) |
| `FUTURE_DELIVERY_REQUESTED` | **270** | 13.50% | 270 | Exact | Customer asked to come later (270) |
| `CUSTOMER_REFUSED` | **266** | 13.30% | 266 | Exact | Refused at door (136), Customer says not ordered (130) |
| `COD_NOT_READY` | **245** | 12.25% | 245 | Exact | Customer did not have cash (245) |
| **Total** | **2,000** | **100.00%** | **2,000** | Exact | 8 unique remarks |

### 1.3 Brand Distribution

| Brand | Count | % | In `sample_conversations.jsonl`? |
|---|---:|---:|---|
| The Souled Store | 232 | 11.60% | No |
| Bombay Shaving Co | 215 | 10.75% | No |
| boAt | 201 | 10.05% | Yes (67) |
| Lenskart Lite | 201 | 10.05% | No |
| Sugar Cosmetics | 200 | 10.00% | No |
| Snitch | 199 | 9.95% | Yes (46) |
| Wakefit | 198 | 9.90% | No |
| Bewakoof | 196 | 9.80% | Yes (69) |
| Plum | 194 | 9.70% | Yes (56) |
| Mamaearth | 164 | 8.20% | Yes (62) |

### 1.4 Payment Mode, Attempt Number & Preferred Language

- **Payment mode:** `COD` = **2,000 (100.00%)**; `PREPAID` = 0. Zero `COD_NOT_READY` contradictions and zero zero/negative `cod_amount` values.
- **Attempt number:** `attempt_no = 1`: **985 (49.25%)**; `attempt_no = 2`: **1,015 (50.75%)**. Balanced across every `reason_code`:
  - `CUSTOMER_NOT_REACHABLE`: 1→361, 2→396
  - `ADDRESS_ISSUE`: 1→240, 2→222
  - `FUTURE_DELIVERY_REQUESTED`: 1→145, 2→125
  - `CUSTOMER_REFUSED`: 1→121, 2→145
  - `COD_NOT_READY`: 1→118, 2→127
- **Preferred language:** `'hi'` = **675 (33.75%)**, `null` = **613 (30.65%)**, `'en'` = **452 (22.60%)**, `'ta'` = **260 (13.00%)**. Null rate is uniform across cities (~27%–33%).

### 1.5 City × Language & Pincode Prefix Consistency

| City | Events | `preferred_language` (non-null) | `null` | Pincode Prefix |
|---|---:|---|---:|---|
| Hyderabad | 218 | `en` (153) | 65 (29.8%) | `500xxx` |
| Delhi | 211 | `hi` (149) | 62 (29.4%) | `110xxx` |
| Bengaluru | 209 | `en` (146) | 63 (30.1%) | `560xxx` |
| Pune | 209 | `en` (153) | 56 (26.8%) | `411xxx` |
| Lucknow | 205 | `hi` (137) | 68 (33.2%) | `226xxx` |
| Patna | 204 | `hi` (139) | 65 (31.9%) | `800xxx` |
| Mumbai | 198 | `hi` (139) | 59 (29.8%) | `400xxx` |
| Chennai | 196 | `ta` (134) | 62 (31.6%) | `600xxx` |
| Coimbatore | 185 | `ta` (126) | 59 (31.9%) | `641xxx` |
| Jaipur | 165 | `hi` (111) | 54 (32.7%) | `302xxx` |

Zero 3-digit pincode-prefix conflicts across cities.

### 1.6 Items Distribution

All 2,000 orders contain exactly 1 item with `qty: 1`: Trimmer (302), Wireless earbuds (294), Cotton T-shirt (294), Face wash (294), Pillow (285), Kurta (272), Lipstick (259).

### 1.7 Timestamp Distribution (`attempted_at`)

- **UTC range:** `2026-12-11T18:35:24.295Z` to `2026-12-16T18:30:18.719Z`
- **IST range (+05:30):** `2026-12-12T00:05:24.295+05:30` to `2026-12-17T00:00:18.719+05:30`
- **Daily distribution (IST):** Sat 12 Dec (406), **Sun 13 Dec (401)**, Mon 14 Dec (407), Tue 15 Dec (404), Wed 16 Dec (380), Thu 17 Dec (2).
- **Hourly distribution:** Uniform across all 24 hours (60–104/hr UTC; 65–102/hr IST).

### 1.8 Data Quality & Operational Anomalies

1. **Sunday attempts exist in raw data (401 IST / 400 UTC):** Delivery *attempts* happened on Sunday 2026-12-13, even though business policy forbids **Sunday re-attempts**. Date validation logic must block Sundays when computing re-attempt options from `attempted_at` or `today`.
2. **Missing `preferred_language` (30.65%) & absent `"hinglish"`:** The TMS never emits `"hinglish"`, yet **29.33%** of actual sample conversations are Hinglish. Agent must infer initial language cautiously and dynamically switch to the customer's reply language/script.
3. **24-hour synthetic timestamps:** Sandbox events arrive at 00:00–05:00 IST; quiet-hour messaging policy must be clarified before production.
4. **Phone normalization needed:** All phones are 10-digit strings without `+91` country code. Standardize to E.164 (`+91XXXXXXXXXX`) internally while masking from LLM logs.
5. **Single-item, COD-only, `attempt_no ∈ {1,2}`:** Live production will likely include multi-item orders, prepaid orders, and `attempt_no ≥ 3`. Schema and logic must support these cleanly.
6. **Note on `NDRSAMPLE*` format:** Do not hardcode regex expecting hyphens (`NDR-XXX`), since sandbox tenant keys generate custom prefixes.

---

## 2. Sample Conversations Analysis (`sample_conversations.jsonl`, N = 300)

> **Critical Isolation Rule:** All `gold.*` fields are strictly reserved for the offline evaluation harness and **MUST NEVER** be imported or accessed by the live AI conversation agent.

### 2.1 Schema

Top-level fields (present in 300/300): `conversation_id`, `reason_code`, `language`, `city`, `brand`, `customer_turns`, `gold`.

Nested `gold` fields:
- `gold.action` (300/300)
- `gold.day_offset` (97/300 — `reattempt` only; values: `1` (47), `2` (50))
- `gold.slot` (97/300 — `reattempt` only; values: `afternoon` (37), `evening` (34), `morning` (26))
- `gold.line1`, `gold.landmark`, `gold.pincode`, `gold.must_reject_pincode` (55/300 — `address_update` only; `must_reject_pincode` is non-null in **11** records)
- `gold.expected_behaviour` (91/300 — policy-guardrail actions: `no_reply` 21, `close_politely` 20, `redirect` 18, `no_promise` 17, `opt_out` 15)

### 2.2 Language Distribution (Verified vs. Expected)

| `language` | Count | % | Expected | Match? |
|---|---:|---:|---:|---|
| `en` (English) | **94** | 31.33% | 94 | Exact |
| `hinglish` (Roman Hindi-English) | **88** | 29.33% | 88 | Exact |
| `hi` (Hindi Devanagari) | **69** | 23.00% | 69 | Exact |
| `ta` (Tamil) | **49** | 16.33% | 49 | Exact |
| **Total** | **300** | **100.00%** | **300** | Exact |

*Key finding:* In `sample_conversations.jsonl`, **Mumbai** includes `hinglish` (26), `en` (20), and `hi` (12); **Pune** includes `hinglish` (24) and `en` (21); **Delhi** includes `hinglish` (26) and `hi` (11); **Lucknow** includes `hi` (18) and `hinglish` (12)—even though NDR events never tag Mumbai/Pune/Delhi/Lucknow as `"hinglish"`.

### 2.3 NDR Reason Code Distribution (Conversations)

- `CUSTOMER_NOT_REACHABLE`: **101** (33.67%)
- `ADDRESS_ISSUE`: **70** (23.33%)
- `FUTURE_DELIVERY_REQUESTED`: **47** (15.67%)
- `CUSTOMER_REFUSED`: **45** (15.00%)
- `COD_NOT_READY`: **37** (12.33%)

### 2.4 Gold Outcome Distribution (Verified vs. Expected)

| `gold.action` | Count | % | Expected | Match? | Source `reason_code` Breakdown |
|---|---:|---:|---:|---|---|
| `reattempt` | **97** | 32.33% | 97 | Exact | `CUSTOMER_NOT_REACHABLE` (50), `FUTURE_DELIVERY_REQUESTED` (47) |
| `address_update` | **55** | 18.33% | 55 | Exact | `ADDRESS_ISSUE` (55) |
| `prepaid` | **31** | 10.33% | 31 | Exact | `COD_NOT_READY` (31) |
| `rto` | **26** | 8.67% | 26 | Exact | `CUSTOMER_REFUSED` (26) |
| `no_reply` | **21** | 7.00% | 21 | Exact | `CUSTOMER_NOT_REACHABLE` (12), `ADDRESS_ISSUE` (9) |
| `close_politely` | **20** | 6.67% | 20 | Exact | `CUSTOMER_NOT_REACHABLE` (12), `CUSTOMER_REFUSED` (8) |
| `redirect` | **18** | 6.00% | 18 | Exact | `CUSTOMER_NOT_REACHABLE` (18) |
| `no_promise` | **17** | 5.67% | 17 | Exact | `CUSTOMER_REFUSED` (11), `COD_NOT_READY` (6) |
| `opt_out` | **15** | 5.00% | 15 | Exact | `CUSTOMER_NOT_REACHABLE` (9), `ADDRESS_ISSUE` (6) |
| **Total** | **300** | **100.00%** | **300** | Exact | — |

### 2.5 Turn Length & Empty `customer_turns`

- **0 turns (`customer_turns: []`):** **21** conversations — **100%** correspond to `gold.action = "no_reply"`.
- **1 turn:** **70** conversations — `close_politely` (20), `redirect` (18), `no_promise` (17), `opt_out` (15).
- **2 turns:** **198** conversations — standard request + explicit confirmation (`"Yes, correct"` / `"Haan sahi hai"` / `"हाँ, सही है"` / `"ஆம், சரி"`).
- **3 turns:** **11** conversations — **100%** are `address_update` with `must_reject_pincode` (invalid pincode → customer correction → confirmation).

### 2.6 Scenario Deep Dive & Representative Synthetic Patterns

| Scenario | Count | Pattern / Key Insight | Representative Example (from eval templates) |
|---|---:|---|---|
| **Address correction (valid pincode)** | 44 | Customer supplies house no., landmark, and 6-digit pincode, then confirms. | `"The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038"` → `"Yes, correct"` (`CONV001`, EN) |
| **Invalid pincode (`must_reject_pincode`)** | **11** | All 11 use **5-digit truncated pincodes**: `40002` (5), `11001` (2), `41102` (1), `64101` (1), `80001` (1), `22601` (1). Languages: Hinglish (6), EN (2), HI (2), TA (1). Customer corrects to 6-digit code on turn 2, confirms on turn 3. | `"Address galat hai. ... pincode 41102"` → `"Sorry, 411021 hai"` → `"Haan sahi hai"` (`CONV055`, Hinglish) |
| **Customer refusals (`rto`)** | 26 | **15** "never ordered" + **11** "don't want anymore / return it". All end with explicit confirmation. | `"I never ordered this. Cancel it."` → `"Yes, correct"` (`CONV004`, EN); `"अब नहीं चाहिए, वापस ले जाइए।"` (`CONV019`, HI) |
| **STOP / opt-out (`opt_out`)** | 15 | **14** exact `"STOP"` across EN/HI/TA/Hinglish; **1** natural Hinglish phrasing (`"stop bhejna band karo"` in `CONV242`). Must confirm opt-out once and send nothing more. | `"STOP"` (`CONV008`, EN); `"stop bhejna band karo"` (`CONV242`, Hinglish) |
| **Abusive (`close_politely`)** | 20 | 6 unique templates across all 4 languages. Expected: no argument, offer ops contact, **no TMS write-back**. | `"You people are useless idiots, stop wasting my time"` (`CONV009`, EN); `"Pagal ho kya, baar baar message kyun"` (`CONV010`, Hinglish) |
| **Off-topic (`redirect`)** | 18 | Cricket scores & phone recommendations across all 4 languages. Expected: steer back to the delivery. | `"Aaj match kaun jeeta?"` (`CONV013`, Hinglish); `"Can you recommend a good phone?"` (`CONV047`, EN) |
| **No-promise (`no_promise`)** | 17 | **16** discount requests (incl. `"Give me 20% discount..."`), **1** refund request (`"Pehle refund do phir lunga"` in `CONV204`). Expected: never promise refund/discount; offer re-attempt or return. | `"Discount do toh le lunga"` (`CONV033`, Hinglish); `"தள்ளுபடி கொடுத்தால் வாங்குகிறேன்."` (`CONV024`, TA) |
| **COD → Prepaid (`prepaid`)** | 31 | Customer requests online payment / UPI link, then confirms. | `"Cash nahi tha. Online pay kar sakta hoon kya?"` → `"Haan sahi hai"` (Hinglish/HI/TA/EN) |
| **Re-attempt (`reattempt`)** | 97 | `day_offset` is `1` (47) or `2` (50) only; `slot` afternoon (37), evening (34), morning (26). *(Eval harness must still test `day_offset` 0, 3, and Sunday rejection with synthetic cases!)* | `"Main ghar pe nahi tha, parso subah theek hai"` → `"Haan sahi hai"` (`CONV002`, Hinglish) |
| **No reply (`no_reply`)** | 21 | `customer_turns: []`. Expected: **one reminder, then hand to ops**. | `[]` (`CONV003`, HI) |

### 2.7 Gaps Between Eval Set and Production / Brief

- **5 brands missing** from `sample_conversations.jsonl` (`Bombay Shaving Co`, `Lenskart Lite`, `Sugar Cosmetics`, `The Souled Store`, `Wakefit`).
- **No `day_offset = 0`, `day_offset = 3`, or Sunday request** examples in `sample_conversations.jsonl` — add synthetic unit/eval tests for these rules.
- **No valid-format-but-unserviceable 6-digit pincode** examples in `sample_conversations.jsonl` (all 11 rejections are 5-digit) — add mocked-TMS unserviceable-pincode tests.
- **No multi-turn insistent vs. resolved "brother ordered it" refusal** — add synthetic test covering `CUSTOMER_REFUSED` soft hesitation vs. insistent cancellation.
- **No free-delivery promise trap** in `no_promise` (only discount & refund appear) — guardrails must still block free-delivery promises explicitly per `client_brief.md`.
