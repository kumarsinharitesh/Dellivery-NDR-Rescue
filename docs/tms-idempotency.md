# TMS Idempotency & Lost-Response Reconciliation

---

## 1. Two Layers of Protection

1. **Application logical operation uniqueness (`TmsWriteIntent`):**
   - `logicalOperationKey` (`@unique`) identifies a single customer-confirmed intent (e.g., `reattempt:{awb}:{opId}`, `opt-out:{awb}`).
   - `idempotencyKey` (`@unique`, format `idem_<uuid>`) is generated **once** before the first remote call and **never changes** across retries or reconciliation.
   - `payloadFingerprint` stores canonical sorted-key SHA-256 of `{ actionType, payload }`. Submitting the same `logicalOperationKey` with a modified payload throws `ConflictError` (`409`).
2. **Database-level concurrency guard (partial unique index):**
   - `uq_active_reschedule_per_shipment` on `tms_write_intents(shipment_id)` WHERE `action_type = 'REATTEMPT'` AND `status IN ('PENDING', 'IN_PROGRESS', 'UNKNOWN', 'RECONCILING')`.
   - Even concurrent requests with *different* `logicalOperationKey` values cannot create two active re-attempt reschedules for the same shipment.

## 2. Write Lifecycle State Transitions

```text
PENDING ──► IN_PROGRESS ──► SUCCEEDED
   ▲              │
   │              ├──► FAILED (non-retryable 4xx or exhausted 5xx)
   │              │
   │              └──► UNKNOWN (timeout / reset / dropped response)
   │                      │
   │                      ▼
   │                 RECONCILING (GET /v1/shipments/{awb})
   │                  │        │
   └──(not landed;────┘        └──(mutation observed on TMS)──► SUCCEEDED
       same key)
```

## 3. Lost-Response Reconciliation Rules

When a write times out or drops its HTTP response:
1. `TmsWriteIntent.status` becomes `UNKNOWN` while preserving the original `idempotencyKey`.
2. Background scheduler (`TMS_RECONCILE_UNKNOWN`) transitions it to `RECONCILING` and queries `GET /v1/shipments/{awb}`.
3. Inspection per action type:
   - `REATTEMPT`: `status === 'REATTEMPT_SCHEDULED'` and `next_attempt.{date, slot}` match payload.
   - `ADDRESS_UPDATE`: `address.pincode`, `address.city`, and `address.landmark` match payload.
   - `PREPAID_LINK`: `payment_mode` contains `PREPAID`.
   - `RTO`: `status` starts with `RTO`.
   - `OPT_OUT`: `opted_out === true`.
4. If confirmed landed → transitions directly to `SUCCEEDED`, writes idempotent `TMS_RECONCILIATION` + `TMS_WRITE_SUCCEEDED` timeline events, and updates `Shipment.deliveryStatus`.
5. If not yet reflected → resets to `PENDING` and retries with the **exact same `idempotencyKey`**.
6. Customers are **never** told an action succeeded until TMS confirms it.

## 4. Verified Live Sandbox Behavior

During live sandbox testing (`tests/tms.sandbox.live.test.ts`), calling `POST /v1/shipments/{awb}/reattempt` twice with the same `Idempotency-Key` returned HTTP `200` both times and produced **exactly 1** `REATTEMPT_SCHEDULED` entry on `GET /v1/shipments/{awb}.timeline`.

## 5. Timeline Deduplication

Every retryable event in `recordTimelineEvent()` carries a deterministic `dedupeKey` (unique constraint `timeline_events_dedupe_key_key`), preventing duplicate `NDR_IMPORTED`, `WEBHOOK_RECEIVED`, `PINCODE_VERIFIED`, `TMS_WRITE_SUCCEEDED`, `OPT_OUT_RECORDED`, or `DELIVERY_STATUS_CHANGED` entries during retries.
