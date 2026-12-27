# Phase 7 Operational Runbook

## 1. Database Migration & Backups
- **Deploy migrations (never `db push`):**
  ```bash
  npx prisma migrate deploy --schema=prisma/schema.prisma
  npx prisma migrate status --schema=prisma/schema.prisma
  ```
- **Backup & Restore verification (Render Managed Postgres):** Enable automated daily backups & Point-in-Time Recovery. Before claiming a restore works, restore a snapshot to an isolated staging DB and run `npx prisma migrate status` + `/health`.
- **Encryption key invariant:** Never rotate `APP_ENCRYPTION_KEY` without an offline re-encryption migration job; losing it makes encrypted phones/addresses/messages unreadable.

## 2. Data Retention & Privacy Policy
- Raw pilot pack (`data/raw/`) is never imported into production.
- Evaluation contexts (`eval_conversation_contexts`) auto-expire after 1 hour (`expires_at`) via `EvalContextService.cleanupExpiredContexts()`.
- Voice recording is disabled by default (`VOICE_RECORDING_ENABLED=false`).
- Permanent `opt_outs` records (`phone_hash`) are retained indefinitely to honor `STOP` suppression across future shipments.
- Application logs retain redacted operational metadata only (30-day recommended log retention).

## 3. Incident Response Procedures
- **Stuck `UNKNOWN` TMS writes:** Do NOT generate a new idempotency key. Trigger reconciliation via worker (`TMS_RECONCILE_UNKNOWN`) or inspect `GET /v1/shipments/{awb}`. If state remains ambiguous, escalate to Ops (`/ops/handover`).
- **Sarvam 105B outage / malformed JSON spike:** Backend retries bounded attempts and safely routes unresolvable turns to `NEEDS_HUMAN` with zero TMS mutation. Verify `SARVAM_API_KEY` quota and status.
- **Worker crash / stuck leases:** `lease-recovery` runs every 30s (`recoverExpiredLeases()`) to unlock expired jobs safely. Restart worker service if stalled; zero data loss because jobs live in PostgreSQL.
- **Accidental secret exposure:** Immediately rotate affected key(s) in Render/Vercel dashboards, invalidate sessions (`JWT_SECRET` rotation), and audit logs.
- **Emergency AI pause:** Ops leads take over conversations individually via `/ops/handover` (`controlMode = HUMAN` pauses Sarvam 105B immediately) or remove `TMS_API_KEY` to pause polling.

## 4. Rollback
- Roll back Render backend/worker to the previous healthy deploy in the Render dashboard.
- All 5 Prisma migrations are strictly additive — code rollbacks remain compatible with the schema.
- Roll back Vercel frontend instantaneously via Deployments → Promote Previous.
