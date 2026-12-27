import type { OutcomeAction } from "@prisma/client";
import {
  GOLD_TO_PRISMA_OUTCOME,
  OUTCOME_TO_TMS_ACTION,
  type GoldOutcomeAction,
  type SupportedLanguage,
  type SupportedScript,
} from "../integrations/sarvam/schemas.js";

export const PRISMA_TO_GOLD_OUTCOME: Record<OutcomeAction, GoldOutcomeAction> = Object.entries(
  GOLD_TO_PRISMA_OUTCOME,
).reduce(
  (acc, [gold, prisma]) => {
    acc[prisma as OutcomeAction] = gold as GoldOutcomeAction;
    return acc;
  },
  {} as Record<OutcomeAction, GoldOutcomeAction>,
);

export function mapDatasetLangToSupported(lang: "en" | "hinglish" | "hi" | "ta"): {
  language: SupportedLanguage;
  script: SupportedScript;
} {
  switch (lang) {
    case "hi":
      return { language: "hindi", script: "devanagari" };
    case "ta":
      return { language: "tamil", script: "tamil" };
    case "hinglish":
      return { language: "hinglish", script: "latin" };
    default:
      return { language: "english", script: "latin" };
  }
}

export function mapPrismaToGoldAction(action: OutcomeAction | null | undefined): GoldOutcomeAction | null {
  if (!action) return null;
  return PRISMA_TO_GOLD_OUTCOME[action] ?? null;
}

export function mapGoldToExpectedTmsAction(action: GoldOutcomeAction): string | null {
  const prismaAction = GOLD_TO_PRISMA_OUTCOME[action];
  return OUTCOME_TO_TMS_ACTION[prismaAction];
}
