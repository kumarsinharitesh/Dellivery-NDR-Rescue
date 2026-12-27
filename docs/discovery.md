# Dellivery NDR Rescue — Discovery Note

**For:** Ritu Malhotra, Head of Last-Mile Ops, Dellivery | **Scope:** 5-Day Pilot (v1.1) | **Stage:** Phase 0 Discovery

## 1. Executive Summary
Roughly **18%** of Dellivery's COD shipments fail on the first attempt, and the 40-person Gurugram NDR desk reaches only **35%** of customers via manual spreadsheet calls—often after couriers trigger return. **Dellivery NDR Rescue** is an AI-powered, multilingual (English, Hinglish, Hindi, Tamil) chat-first rescue platform integrated with the legacy TMS to reach every eligible customer within **30 minutes**, resolve actionable failures safely, support instant human takeover, and keep cost **≤ ₹10 per rescued shipment**.

## 2. Business Problem
Pilot D2C brands face a **31% RTO rate** *(distinct from the ~18% first-attempt COD NDR rate)*. Each RTO costs brands **₹150–₹200** in two-way freight, driving churn. Manual follow-up misses the next courier run, while ad-hoc promises (e.g., an unauthorized 10% discount billed back to Dellivery), unvalidated pincodes, missing idempotency headers (double-booked runs), and manual opt-outs expose Dellivery to financial and legal risk.

## 3. Users and Stakeholders
- **Ritu Malhotra (Head of Last-Mile Ops):** Sponsor; needs Friday demo with live rescue count, human takeover, and cost/rescue ≤ ₹10.
- **Fatima & 40-person NDR Desk (Gurugram):** Operators; need one console for live chats, escalations, and one-click takeover.
- **Karan & TMS Engineering:** Enforce 30 req/min rate limit, polling + webhooks, pincode validation, and `Idempotency-Key` writes.
- **D2C Brands (10 in sandbox; 5 in eval set):** Require RTO < 24%, zero unauthorized promises, and honest delivery tracking.
- **End Customers & Couriers:** Customers need respectful, native-language chat; couriers need accurate, non-duplicated next-run instructions.

## 4. Current Manual Workflow
1. Courier attempts delivery → 2. Fails → 3. NDR created in TMS → 4. Desk calls customers from a spreadsheet → 5. Responses logged manually → 6. TMS updated → 7. Courier receives instructions (often too late).

## 5. Operational Bottlenecks
- **Low reach (35%):** Cold calls miss switched-off phones/working customers; spreadsheet exports lag courier events.
- **Language gap:** 30.65% of NDR records lack `preferred_language`; TMS never labels `"hinglish"`, yet **29.33%** of eval chats use Hinglish.
- **Fragile TMS writes:** 5-digit/unserved pincodes fail; retries without `Idempotency-Key` duplicate courier runs; TMS suffers 500s and caps traffic at **30 req/min**.
- **Missing guardrails:** No automated enforcement for no-promise, `STOP` opt-out, polite abuse closure, or one-reminder limits.

## 6. Proposed AI Workflow
1. **Ingest:** Continuous TMS **polling (50/page)** + webhooks, deduplicated on `ndr_id`, rate-limited < 30 req/min.
2. **Reach (≤ 30 min):** Multilingual chat outreach with masked PII (zero phone/address in external LLM calls).
3. **Converse & Validate:** **Sarvam 105B** paired with a deterministic state machine, business-rule validator, and TMS pincode validator. Rules: re-attempts *today to +3 days*, **no Sundays**, slots `morning`/`afternoon`/`evening`; addresses require house no., landmark, and valid served pincode; COD-not-ready offers TMS-sent prepaid link; insistent "never ordered" → RTO; abusive → polite close (no write-back); `STOP` → permanent opt-out; no reply → **1 reminder**, then human queue.
4. **Confirm & Write:** Explicit customer confirmation precedes any mutating TMS call; every write carries a persistent `Idempotency-Key` with safe retry and `UNKNOWN` reconciliation.
5. **Operate:** Dashboard surfaces live chats, timeline, rescue vs. confirmed-delivery KPIs, cost/rescue, and human takeover.

## 7. Measurable Success Metrics
| Metric | Baseline | Target |
|---|---|---|
| First-attempt COD NDR rate | ~18% (volume context) | Tracked separately from RTO |
| Customer contact SLA | 35% manual contact | **100% eligible reached ≤ 30 min** |
| Pilot-brand RTO rate | **31%** | **< 24%** (4 weeks) |
| Re-attempt success rate | Unmeasured | **> 70%** |
| Median resolution time | Multi-hour / post-RTO | **< 2 hours** |
| Cost per rescued shipment | Manual desk cost | **≤ ₹10** |
| Double-booked runs / LLM PII leaks | Occurred / compliance risk | **0 / 0** |

*Scheduled re-attempts are tracked separately from confirmed deliveries.*

## 8. Project Scope (5-Day Pilot)
- TMS sandbox ingestion (poller + webhook, ≤ 30 req/min limiter, retry/reconcile, `Idempotency-Key`).
- PostgreSQL persistence, encrypted PII fields, permanent opt-outs, audit log, and cost ledger.
- Multilingual AI agent (EN/Hinglish/HI/TA) with deterministic guardrails, pincode check, and explicit confirmation.
- Ops dashboard (queue, transcript, shipment timeline, human takeover, KPIs & ₹/rescue).
- Offline evaluation harness over all 300 sample conversations (gold labels strictly isolated).

## 9. Non-Scope
- Production WhatsApp/SMS BSP setup, custom payment-link UI (TMS sends link), and live telephony rollout (voice fallback architecture ready; mocked/flagged in pilot).
- Courier app or core TMS modifications; non-COD orders; automated discounts/refunds; brand billing portals.

## 10. Dependencies
- TMS sandbox tenant key (`POST /v1/sandbox/tenants`) and verified endpoint schemas (feed, pincode, write actions, opt-out).
- Sarvam 105B API credentials, latency SLA, and per-token pricing to validate ≤ ₹10 unit economics.
- Legal sign-off on PII redaction policy and permanent opt-out retention; Ops UAT availability on Day 4.

## 11. Risks and Mitigations
| Risk | Mitigation |
|---|---|
| TMS 500s / dropped webhooks | Authoritative polling + backoff + durable `UNKNOWN` reconciliation. |
| Double-booked courier runs | Immutable `Idempotency-Key` persisted pre-call and reused on retry. |
| Banned promises / hallucinations | Deterministic post-generation filter; LLM cannot call TMS directly. |
| Third-party AI PII leakage | Redaction gateway strips phone/name/address/AWB before LLM calls. |
| Unit cost > ₹10/rescue | Compact prompts, deterministic fast-paths (`STOP`, yes/no), live metering. |
| Missing language / Hinglish | City-default greeting + dynamic script detection on first reply. |

## 12. Five-Day Implementation Plan
| Day | Deliverables & Gate |
|---|---|
| **Day 1** | DB schema, state machines, TMS sandbox client (rate limiter, poller, idempotent stub), PII redaction layer. |
| **Day 2** | Agent orchestrator + Sarvam 105B, EN/Hinglish/HI/TA flows, rule & pincode validators, confirmation gate. |
| **Day 3** | Durable TMS write-back + reconciliation, opt-out & 1-reminder scheduler, webhook handler, cost ledger. |
| **Day 4** | Ops dashboard (queue, timeline, human takeover, KPIs & ₹/rescue) + 300-conversation offline eval run. |
| **Day 5** | Failure-injection & idempotency tests, PII-leak audit, hardening, Friday demo with Ritu, Fatima, Karan. |
