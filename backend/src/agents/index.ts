import { getPrisma } from "../config/prisma.js";
import { getSarvamClient } from "../integrations/sarvam/index.js";
import { getTmsClient } from "../integrations/tms/index.js";
import { OptOutService } from "../services/optOut.service.js";
import { TmsWriteService } from "../services/tmsWrite.service.js";
import { ConversationOrchestrator } from "./conversationOrchestrator.service.js";
import { OutcomeExecutorService } from "./outcomeExecutor.service.js";

export function createConversationOrchestrator(): ConversationOrchestrator {
  const prisma = getPrisma();
  const tmsClient = getTmsClient();
  const tmsWriteService = new TmsWriteService(prisma, tmsClient);
  const optOutService = new OptOutService(prisma, tmsWriteService);
  const outcomeExecutor = new OutcomeExecutorService(prisma, tmsWriteService, tmsClient);
  const sarvamClient = getSarvamClient();
  return new ConversationOrchestrator(
    prisma,
    sarvamClient,
    outcomeExecutor,
    optOutService,
    tmsClient,
  );
}

export { ConversationOrchestrator } from "./conversationOrchestrator.service.js";
export { OutcomeExecutorService } from "./outcomeExecutor.service.js";
export { getSarvamObservabilityMetrics } from "./modelUsage.service.js";
export { cancelPendingReminders, scheduleSingleReminderIfConfigured } from "./reminder.service.js";
