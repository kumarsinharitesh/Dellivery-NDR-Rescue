-- AlterTable
ALTER TABLE "background_jobs" ADD COLUMN     "lease_expires_at" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "timeline_events" ADD COLUMN     "dedupe_key" TEXT;

-- AlterTable
ALTER TABLE "tms_write_intents" ADD COLUMN     "last_reconciled_at" TIMESTAMPTZ(6),
ADD COLUMN     "payload_fingerprint" TEXT;

-- CreateTable
CREATE TABLE "tms_rate_limit_buckets" (
    "api_key_hash" TEXT NOT NULL,
    "window_start" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "request_count" INTEGER NOT NULL DEFAULT 0,
    "next_allowed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "blocked_until" TIMESTAMPTZ(6),
    "total_requests" INTEGER NOT NULL DEFAULT 0,
    "total_wait_ms" BIGINT NOT NULL DEFAULT 0,
    "total_429s" INTEGER NOT NULL DEFAULT 0,
    "total_retries" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tms_rate_limit_buckets_pkey" PRIMARY KEY ("api_key_hash")
);

-- CreateTable
CREATE TABLE "tms_sync_cursors" (
    "id" UUID NOT NULL,
    "tenant_key" TEXT NOT NULL DEFAULT 'default',
    "sync_scope" TEXT NOT NULL,
    "last_page" INTEGER NOT NULL DEFAULT 0,
    "next_page" INTEGER,
    "total_reported" INTEGER,
    "records_ingested" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'IDLE',
    "last_error" TEXT,
    "last_started_at" TIMESTAMPTZ(6),
    "last_completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tms_sync_cursors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tms_webhook_events" (
    "id" UUID NOT NULL,
    "event_key" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "ndr_id" TEXT,
    "awb" TEXT,
    "payload_enc" BYTEA NOT NULL,
    "payload_sanitized" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "error_message" TEXT,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tms_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tms_sync_cursors_tenant_key_sync_scope_key" ON "tms_sync_cursors"("tenant_key", "sync_scope");

-- CreateIndex
CREATE UNIQUE INDEX "tms_webhook_events_event_key_key" ON "tms_webhook_events"("event_key");

-- CreateIndex
CREATE INDEX "tms_webhook_events_status_received_at_idx" ON "tms_webhook_events"("status", "received_at");

-- CreateIndex
CREATE INDEX "tms_webhook_events_ndr_id_idx" ON "tms_webhook_events"("ndr_id");

-- CreateIndex
CREATE INDEX "tms_webhook_events_awb_idx" ON "tms_webhook_events"("awb");

-- CreateIndex
CREATE INDEX "background_jobs_status_lease_expires_at_idx" ON "background_jobs"("status", "lease_expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "timeline_events_dedupe_key_key" ON "timeline_events"("dedupe_key");

