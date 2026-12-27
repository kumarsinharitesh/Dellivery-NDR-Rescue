-- Additive migration: Customer-initiated in-browser voice chat sessions
-- Strictly separate from Exotel outbound `voice_calls` and never consumes reminders.

CREATE TABLE "browser_voice_sessions" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'BROWSER_VOICE',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "language_code" TEXT,
    "utterance_count" INTEGER NOT NULL DEFAULT 0,
    "tts_characters" INTEGER NOT NULL DEFAULT 0,
    "failure_reason" TEXT,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "browser_voice_sessions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "browser_voice_sessions_conversation_id_started_at_idx" ON "browser_voice_sessions"("conversation_id", "started_at");
CREATE INDEX "browser_voice_sessions_status_idx" ON "browser_voice_sessions"("status");

ALTER TABLE "browser_voice_sessions"
    ADD CONSTRAINT "browser_voice_sessions_conversation_id_fkey"
    FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
