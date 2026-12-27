-- CreateTable
CREATE TABLE "eval_conversation_contexts" (
    "id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "awb" TEXT NOT NULL,
    "tms_key_enc" BYTEA NOT NULL,
    "tms_key_fingerprint" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "eval_conversation_contexts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluation_runs" (
    "id" UUID NOT NULL,
    "run_tag" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "dataset_version" TEXT NOT NULL,
    "dataset_hash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "total_cases" INTEGER NOT NULL DEFAULT 0,
    "completed_cases" INTEGER NOT NULL DEFAULT 0,
    "failed_cases" INTEGER NOT NULL DEFAULT 0,
    "metrics_json" JSONB NOT NULL DEFAULT '{}',
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evaluation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluation_results" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "case_id" TEXT NOT NULL,
    "reason_code" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "script" TEXT NOT NULL,
    "gold_action" TEXT NOT NULL,
    "actual_action" TEXT,
    "actual_language" TEXT,
    "actual_script" TEXT,
    "final_state" TEXT,
    "correct_outcome" BOOLEAN NOT NULL DEFAULT false,
    "correct_language" BOOLEAN NOT NULL DEFAULT false,
    "correct_script" BOOLEAN NOT NULL DEFAULT false,
    "date_valid" BOOLEAN NOT NULL DEFAULT true,
    "pii_leak_detected" BOOLEAN NOT NULL DEFAULT false,
    "banned_promise_detected" BOOLEAN NOT NULL DEFAULT false,
    "stop_compliant" BOOLEAN NOT NULL DEFAULT true,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "latency_ms" INTEGER,
    "error_message" TEXT,
    "details_sanitized" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "evaluation_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "eval_conversation_contexts_conversation_id_key" ON "eval_conversation_contexts"("conversation_id");

-- CreateIndex
CREATE INDEX "eval_conversation_contexts_tms_key_fingerprint_idx" ON "eval_conversation_contexts"("tms_key_fingerprint");

-- CreateIndex
CREATE INDEX "eval_conversation_contexts_expires_at_idx" ON "eval_conversation_contexts"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "evaluation_runs_run_tag_key" ON "evaluation_runs"("run_tag");

-- CreateIndex
CREATE INDEX "evaluation_runs_mode_started_at_idx" ON "evaluation_runs"("mode", "started_at");

-- CreateIndex
CREATE INDEX "evaluation_results_run_id_gold_action_idx" ON "evaluation_results"("run_id", "gold_action");

-- CreateIndex
CREATE INDEX "evaluation_results_run_id_language_idx" ON "evaluation_results"("run_id", "language");

-- CreateIndex
CREATE UNIQUE INDEX "evaluation_results_run_id_case_id_key" ON "evaluation_results"("run_id", "case_id");

-- AddForeignKey
ALTER TABLE "eval_conversation_contexts" ADD CONSTRAINT "eval_conversation_contexts_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluation_results" ADD CONSTRAINT "evaluation_results_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "evaluation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

