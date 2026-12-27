-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('COD', 'PREPAID');

-- CreateEnum
CREATE TYPE "NdrReasonCode" AS ENUM ('CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('PENDING', 'OUT_FOR_DELIVERY', 'FAILED_ATTEMPT', 'REATTEMPT_SCHEDULED', 'PREPAID_LINK_PENDING', 'DELIVERED', 'RTO_INITIATED', 'RTO_COMPLETED');

-- CreateEnum
CREATE TYPE "NdrState" AS ENUM ('NEW', 'PROCESSING', 'CONTACT_PENDING', 'CONTACTED', 'RESOLVED', 'NEEDS_HUMAN', 'OPTED_OUT');

-- CreateEnum
CREATE TYPE "ConversationState" AS ENUM ('CREATED', 'ACTIVE', 'WAITING_CUSTOMER', 'COLLECTING_INFO', 'AWAITING_CONFIRMATION', 'PROCESSING_TMS', 'RESOLVED', 'NEEDS_HUMAN', 'CLOSED', 'OPTED_OUT');

-- CreateEnum
CREATE TYPE "ControlMode" AS ENUM ('AI', 'HUMAN');

-- CreateEnum
CREATE TYPE "MessageDirection" AS ENUM ('INBOUND', 'OUTBOUND');

-- CreateEnum
CREATE TYPE "SenderType" AS ENUM ('CUSTOMER', 'AI_AGENT', 'HUMAN_OPERATOR', 'SYSTEM');

-- CreateEnum
CREATE TYPE "ContactChannel" AS ENUM ('CHAT', 'WHATSAPP', 'SMS', 'VOICE');

-- CreateEnum
CREATE TYPE "OutcomeAction" AS ENUM ('REATTEMPT', 'ADDRESS_UPDATE', 'PREPAID', 'RTO', 'NO_REPLY', 'CLOSE_POLITELY', 'REDIRECT', 'NO_PROMISE', 'OPT_OUT');

-- CreateEnum
CREATE TYPE "TmsActionType" AS ENUM ('REATTEMPT', 'ADDRESS_UPDATE', 'PREPAID_LINK', 'RTO', 'OPT_OUT');

-- CreateEnum
CREATE TYPE "TmsWriteStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'SUCCEEDED', 'FAILED', 'UNKNOWN', 'RECONCILING');

-- CreateEnum
CREATE TYPE "TakeoverStatus" AS ENUM ('ACTIVE', 'RELEASED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "VoiceCallStatus" AS ENUM ('NOT_REQUIRED', 'QUEUED', 'INITIATED', 'ANSWERED', 'COMPLETED', 'FAILED', 'OPTED_OUT');

-- CreateEnum
CREATE TYPE "BackgroundJobStatus" AS ENUM ('PENDING', 'LOCKED', 'COMPLETED', 'FAILED', 'DEAD_LETTER', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ContactAttemptStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'SKIPPED_OPT_OUT');

-- CreateEnum
CREATE TYPE "OptOutSyncState" AS ENUM ('PENDING', 'SYNCED', 'FAILED');

-- CreateTable
CREATE TABLE "brand_configs" (
    "id" UUID NOT NULL,
    "brand_code" TEXT NOT NULL,
    "brand_name" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "max_attempts" INTEGER NOT NULL DEFAULT 3,
    "allow_prepaid_switch" BOOLEAN NOT NULL DEFAULT true,
    "allow_address_update" BOOLEAN NOT NULL DEFAULT true,
    "rto_target_pct" DECIMAL(5,2) NOT NULL DEFAULT 24.0,
    "policies_json" JSONB NOT NULL DEFAULT '{}',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "brand_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipments" (
    "id" UUID NOT NULL,
    "tenant_key" TEXT NOT NULL DEFAULT 'default',
    "awb" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "brand_config_id" UUID,
    "payment_mode" "PaymentMode" NOT NULL,
    "cod_amount_inr" INTEGER NOT NULL,
    "customer_phone_hash" TEXT NOT NULL,
    "customer_name_enc" BYTEA NOT NULL,
    "customer_phone_enc" BYTEA NOT NULL,
    "address_line1_enc" BYTEA NOT NULL,
    "address_city" TEXT NOT NULL,
    "address_pincode" TEXT NOT NULL,
    "items_json" JSONB NOT NULL,
    "delivery_status" "DeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "latest_attempt_no" INTEGER NOT NULL DEFAULT 0,
    "delivered_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ndr_events" (
    "id" UUID NOT NULL,
    "ndr_id" TEXT NOT NULL,
    "shipment_id" UUID NOT NULL,
    "reason_code" "NdrReasonCode" NOT NULL,
    "courier_remark" TEXT NOT NULL,
    "attempt_no" INTEGER NOT NULL,
    "attempted_at" TIMESTAMPTZ(6) NOT NULL,
    "preferred_language" TEXT,
    "state" "NdrState" NOT NULL DEFAULT 'NEW',
    "resolution_outcome" "OutcomeAction",
    "source" TEXT NOT NULL DEFAULT 'POLL',
    "payload_fingerprint" TEXT,
    "sla_due_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ndr_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversations" (
    "id" UUID NOT NULL,
    "ndr_event_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "state" "ConversationState" NOT NULL DEFAULT 'CREATED',
    "control_mode" "ControlMode" NOT NULL DEFAULT 'AI',
    "detected_language" TEXT,
    "reminder_count" INTEGER NOT NULL DEFAULT 0,
    "reminder_sent_at" TIMESTAMPTZ(6),
    "collected_slots_json" JSONB NOT NULL DEFAULT '{}',
    "proposed_action_json" JSONB,
    "last_customer_msg_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "messages" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "external_msg_id" TEXT,
    "direction" "MessageDirection" NOT NULL,
    "sender_type" "SenderType" NOT NULL,
    "channel" "ContactChannel" NOT NULL DEFAULT 'CHAT',
    "body_redacted" TEXT NOT NULL,
    "body_enc" BYTEA NOT NULL,
    "language" TEXT,
    "metadata_json" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversation_outcomes" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "action" "OutcomeAction" NOT NULL,
    "reason_summary" TEXT,
    "structured_payload_json" JSONB NOT NULL DEFAULT '{}',
    "confirmed_by_customer" BOOLEAN NOT NULL DEFAULT false,
    "confirmed_at" TIMESTAMPTZ(6),
    "tms_synced" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "conversation_outcomes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timeline_events" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "ndr_event_id" UUID,
    "event_type" TEXT NOT NULL,
    "actor_type" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "payload_sanitized" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "timeline_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tms_write_intents" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "ndr_event_id" UUID,
    "conversation_id" UUID,
    "action_type" "TmsActionType" NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "logical_operation_key" TEXT NOT NULL,
    "status" "TmsWriteStatus" NOT NULL DEFAULT 'PENDING',
    "request_payload_enc" BYTEA,
    "request_payload_sanitized" JSONB NOT NULL DEFAULT '{}',
    "response_sanitized" JSONB,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_http_status" INTEGER,
    "last_error_code" TEXT,
    "next_retry_at" TIMESTAMPTZ(6),
    "succeeded_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tms_write_intents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opt_outs" (
    "id" UUID NOT NULL,
    "tenant_key" TEXT NOT NULL DEFAULT 'default',
    "phone_hash" TEXT NOT NULL,
    "phone_enc" BYTEA,
    "source" TEXT NOT NULL DEFAULT 'CHAT_STOP',
    "trigger_ndr_id" TEXT,
    "tms_sync_state" "OptOutSyncState" NOT NULL DEFAULT 'PENDING',
    "opted_out_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "opt_outs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "human_takeovers" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "operator_id" TEXT NOT NULL,
    "operator_name" TEXT NOT NULL,
    "reason" TEXT,
    "status" "TakeoverStatus" NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "taken_over_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "released_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "human_takeovers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "voice_calls" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "ndr_event_id" UUID,
    "provider" TEXT NOT NULL DEFAULT 'mock',
    "provider_call_id" TEXT,
    "status" "VoiceCallStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
    "attempt_no" INTEGER NOT NULL DEFAULT 1,
    "duration_sec" INTEGER,
    "outcome_summary" TEXT,
    "cost_paise" INTEGER NOT NULL DEFAULT 0,
    "initiated_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "voice_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "background_jobs" (
    "id" UUID NOT NULL,
    "job_type" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "shipment_id" UUID,
    "ndr_event_id" UUID,
    "payload_json" JSONB NOT NULL DEFAULT '{}',
    "status" "BackgroundJobStatus" NOT NULL DEFAULT 'PENDING',
    "priority" INTEGER NOT NULL DEFAULT 100,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "run_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" TEXT,
    "locked_at" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "background_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "model_usage" (
    "id" UUID NOT NULL,
    "conversation_id" UUID,
    "provider" TEXT NOT NULL DEFAULT 'sarvam',
    "model" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL,
    "output_tokens" INTEGER NOT NULL,
    "cost_inr" DECIMAL(10,4) NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "pii_redacted_verified" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "model_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_contact_attempts" (
    "id" UUID NOT NULL,
    "shipment_id" UUID NOT NULL,
    "ndr_event_id" UUID,
    "conversation_id" UUID,
    "channel" "ContactChannel" NOT NULL,
    "attempt_type" TEXT NOT NULL,
    "attempt_no" INTEGER NOT NULL DEFAULT 1,
    "status" "ContactAttemptStatus" NOT NULL DEFAULT 'QUEUED',
    "destination_hash" TEXT NOT NULL,
    "provider_msg_id" TEXT,
    "error_code" TEXT,
    "attempted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "customer_contact_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "brand_configs_brand_code_key" ON "brand_configs"("brand_code");

-- CreateIndex
CREATE UNIQUE INDEX "brand_configs_brand_name_key" ON "brand_configs"("brand_name");

-- CreateIndex
CREATE UNIQUE INDEX "shipments_awb_key" ON "shipments"("awb");

-- CreateIndex
CREATE INDEX "shipments_customer_phone_hash_idx" ON "shipments"("customer_phone_hash");

-- CreateIndex
CREATE INDEX "shipments_brand_delivery_status_idx" ON "shipments"("brand", "delivery_status");

-- CreateIndex
CREATE INDEX "shipments_address_city_address_pincode_idx" ON "shipments"("address_city", "address_pincode");

-- CreateIndex
CREATE INDEX "shipments_tenant_key_awb_idx" ON "shipments"("tenant_key", "awb");

-- CreateIndex
CREATE UNIQUE INDEX "ndr_events_ndr_id_key" ON "ndr_events"("ndr_id");

-- CreateIndex
CREATE INDEX "ndr_events_shipment_id_attempt_no_idx" ON "ndr_events"("shipment_id", "attempt_no");

-- CreateIndex
CREATE INDEX "ndr_events_state_sla_due_at_idx" ON "ndr_events"("state", "sla_due_at");

-- CreateIndex
CREATE INDEX "ndr_events_reason_code_state_idx" ON "ndr_events"("reason_code", "state");

-- CreateIndex
CREATE INDEX "ndr_events_attempted_at_idx" ON "ndr_events"("attempted_at");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_ndr_event_id_key" ON "conversations"("ndr_event_id");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_token_hash_key" ON "conversations"("token_hash");

-- CreateIndex
CREATE INDEX "conversations_state_updated_at_idx" ON "conversations"("state", "updated_at");

-- CreateIndex
CREATE INDEX "conversations_control_mode_state_idx" ON "conversations"("control_mode", "state");

-- CreateIndex
CREATE INDEX "messages_conversation_id_created_at_idx" ON "messages"("conversation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "messages_conversation_id_external_msg_id_key" ON "messages"("conversation_id", "external_msg_id");

-- CreateIndex
CREATE UNIQUE INDEX "conversation_outcomes_conversation_id_key" ON "conversation_outcomes"("conversation_id");

-- CreateIndex
CREATE INDEX "conversation_outcomes_action_confirmed_by_customer_idx" ON "conversation_outcomes"("action", "confirmed_by_customer");

-- CreateIndex
CREATE INDEX "timeline_events_shipment_id_occurred_at_idx" ON "timeline_events"("shipment_id", "occurred_at");

-- CreateIndex
CREATE INDEX "timeline_events_ndr_event_id_occurred_at_idx" ON "timeline_events"("ndr_event_id", "occurred_at");

-- CreateIndex
CREATE INDEX "timeline_events_event_type_idx" ON "timeline_events"("event_type");

-- CreateIndex
CREATE UNIQUE INDEX "tms_write_intents_idempotency_key_key" ON "tms_write_intents"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "tms_write_intents_logical_operation_key_key" ON "tms_write_intents"("logical_operation_key");

-- CreateIndex
CREATE INDEX "tms_write_intents_status_next_retry_at_idx" ON "tms_write_intents"("status", "next_retry_at");

-- CreateIndex
CREATE INDEX "tms_write_intents_shipment_id_action_type_status_idx" ON "tms_write_intents"("shipment_id", "action_type", "status");

-- CreateIndex
CREATE INDEX "tms_write_intents_ndr_event_id_idx" ON "tms_write_intents"("ndr_event_id");

-- CreateIndex
CREATE INDEX "opt_outs_tms_sync_state_idx" ON "opt_outs"("tms_sync_state");

-- CreateIndex
CREATE UNIQUE INDEX "opt_outs_tenant_key_phone_hash_key" ON "opt_outs"("tenant_key", "phone_hash");

-- CreateIndex
CREATE INDEX "human_takeovers_conversation_id_status_idx" ON "human_takeovers"("conversation_id", "status");

-- CreateIndex
CREATE INDEX "human_takeovers_operator_id_status_idx" ON "human_takeovers"("operator_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "voice_calls_provider_call_id_key" ON "voice_calls"("provider_call_id");

-- CreateIndex
CREATE INDEX "voice_calls_shipment_id_attempt_no_idx" ON "voice_calls"("shipment_id", "attempt_no");

-- CreateIndex
CREATE INDEX "voice_calls_status_idx" ON "voice_calls"("status");

-- CreateIndex
CREATE UNIQUE INDEX "background_jobs_dedupe_key_key" ON "background_jobs"("dedupe_key");

-- CreateIndex
CREATE INDEX "background_jobs_status_priority_run_at_idx" ON "background_jobs"("status", "priority", "run_at");

-- CreateIndex
CREATE INDEX "background_jobs_job_type_status_idx" ON "background_jobs"("job_type", "status");

-- CreateIndex
CREATE INDEX "model_usage_conversation_id_idx" ON "model_usage"("conversation_id");

-- CreateIndex
CREATE INDEX "model_usage_model_created_at_idx" ON "model_usage"("model", "created_at");

-- CreateIndex
CREATE INDEX "customer_contact_attempts_shipment_id_channel_attempt_no_idx" ON "customer_contact_attempts"("shipment_id", "channel", "attempt_no");

-- CreateIndex
CREATE INDEX "customer_contact_attempts_conversation_id_attempt_type_idx" ON "customer_contact_attempts"("conversation_id", "attempt_type");

-- CreateIndex
CREATE INDEX "customer_contact_attempts_destination_hash_attempted_at_idx" ON "customer_contact_attempts"("destination_hash", "attempted_at");

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_brand_config_id_fkey" FOREIGN KEY ("brand_config_id") REFERENCES "brand_configs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ndr_events" ADD CONSTRAINT "ndr_events_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_ndr_event_id_fkey" FOREIGN KEY ("ndr_event_id") REFERENCES "ndr_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversation_outcomes" ADD CONSTRAINT "conversation_outcomes_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timeline_events" ADD CONSTRAINT "timeline_events_ndr_event_id_fkey" FOREIGN KEY ("ndr_event_id") REFERENCES "ndr_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tms_write_intents" ADD CONSTRAINT "tms_write_intents_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tms_write_intents" ADD CONSTRAINT "tms_write_intents_ndr_event_id_fkey" FOREIGN KEY ("ndr_event_id") REFERENCES "ndr_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tms_write_intents" ADD CONSTRAINT "tms_write_intents_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "human_takeovers" ADD CONSTRAINT "human_takeovers_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_calls" ADD CONSTRAINT "voice_calls_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "voice_calls" ADD CONSTRAINT "voice_calls_ndr_event_id_fkey" FOREIGN KEY ("ndr_event_id") REFERENCES "ndr_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "background_jobs" ADD CONSTRAINT "background_jobs_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "background_jobs" ADD CONSTRAINT "background_jobs_ndr_event_id_fkey" FOREIGN KEY ("ndr_event_id") REFERENCES "ndr_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_usage" ADD CONSTRAINT "model_usage_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_contact_attempts" ADD CONSTRAINT "customer_contact_attempts_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_contact_attempts" ADD CONSTRAINT "customer_contact_attempts_ndr_event_id_fkey" FOREIGN KEY ("ndr_event_id") REFERENCES "ndr_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_contact_attempts" ADD CONSTRAINT "customer_contact_attempts_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Enforce at most one active REATTEMPT reschedule operation per shipment
CREATE UNIQUE INDEX "uq_active_reschedule_per_shipment" ON "tms_write_intents" ("shipment_id") WHERE "action_type" = 'REATTEMPT' AND "status" IN ('PENDING', 'IN_PROGRESS', 'UNKNOWN', 'RECONCILING');
