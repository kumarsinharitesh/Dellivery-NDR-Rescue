-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ConversationState" ADD VALUE 'COLLECTING_ADDRESS';
ALTER TYPE "ConversationState" ADD VALUE 'COLLECTING_SLOT';
ALTER TYPE "ConversationState" ADD VALUE 'RECONCILING';

-- AlterTable
ALTER TABLE "brand_configs" ADD COLUMN     "brand_tone" TEXT NOT NULL DEFAULT 'warm_concise',
ADD COLUMN     "conversation_style" TEXT,
ADD COLUMN     "greeting_style" TEXT,
ADD COLUMN     "preferred_language" TEXT,
ADD COLUMN     "reminder_delay_minutes" INTEGER,
ADD COLUMN     "supported_languages" JSONB NOT NULL DEFAULT '["english","hinglish","hindi","tamil"]';

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "script" TEXT,
ADD COLUMN     "summary_redacted" TEXT;

-- AlterTable
ALTER TABLE "model_usage" ADD COLUMN     "error_code" TEXT,
ADD COLUMN     "shipment_id" UUID,
ADD COLUMN     "success" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "total_tokens" INTEGER,
ADD COLUMN     "usage_reported" BOOLEAN NOT NULL DEFAULT true,
ALTER COLUMN "input_tokens" SET DEFAULT 0,
ALTER COLUMN "output_tokens" SET DEFAULT 0,
ALTER COLUMN "cost_inr" SET DEFAULT 0;

-- CreateIndex
CREATE INDEX "model_usage_shipment_id_idx" ON "model_usage"("shipment_id");

-- AddForeignKey
ALTER TABLE "model_usage" ADD CONSTRAINT "model_usage_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

