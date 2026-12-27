-- AlterTable
ALTER TABLE "brand_configs" ADD COLUMN     "reminder_channel" TEXT NOT NULL DEFAULT 'CHAT',
ADD COLUMN     "voice_allowed_end" TEXT,
ADD COLUMN     "voice_allowed_start" TEXT,
ADD COLUMN     "voice_fallback_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "voice_language" TEXT,
ADD COLUMN     "voice_max_duration_sec" INTEGER NOT NULL DEFAULT 180,
ADD COLUMN     "voice_provider" TEXT,
ADD COLUMN     "voice_recording_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "voice_speaker_english" TEXT,
ADD COLUMN     "voice_speaker_hindi" TEXT,
ADD COLUMN     "voice_speaker_tamil" TEXT;

-- AlterTable
ALTER TABLE "customer_contact_attempts" ADD COLUMN     "logical_reminder_key" TEXT;

-- AlterTable
ALTER TABLE "voice_calls" ADD COLUMN     "answered_at" TIMESTAMPTZ(6),
ADD COLUMN     "conversation_id" UUID,
ADD COLUMN     "cost_available" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "failure_reason" TEXT,
ADD COLUMN     "language_code" TEXT,
ADD COLUMN     "logical_reminder_key" TEXT,
ADD COLUMN     "metadata_sanitized" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "provider_submit_status" TEXT NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "ringing_at" TIMESTAMPTZ(6),
ADD COLUMN     "stt_duration_sec" INTEGER,
ADD COLUMN     "tts_characters" INTEGER;

-- CreateTable
CREATE TABLE "voice_webhook_events" (
    "id" UUID NOT NULL,
    "event_key" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'exotel',
    "provider_call_id" TEXT,
    "event_type" TEXT NOT NULL,
    "payload_sanitized" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "voice_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "voice_webhook_events_event_key_key" ON "voice_webhook_events"("event_key");

-- CreateIndex
CREATE INDEX "voice_webhook_events_provider_call_id_idx" ON "voice_webhook_events"("provider_call_id");

-- CreateIndex
CREATE INDEX "voice_webhook_events_status_received_at_idx" ON "voice_webhook_events"("status", "received_at");

-- CreateIndex
CREATE UNIQUE INDEX "customer_contact_attempts_logical_reminder_key_key" ON "customer_contact_attempts"("logical_reminder_key");

-- CreateIndex
CREATE UNIQUE INDEX "voice_calls_logical_reminder_key_key" ON "voice_calls"("logical_reminder_key");

-- CreateIndex
CREATE INDEX "voice_calls_conversation_id_idx" ON "voice_calls"("conversation_id");

-- AddForeignKey
ALTER TABLE "voice_calls" ADD CONSTRAINT "voice_calls_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

