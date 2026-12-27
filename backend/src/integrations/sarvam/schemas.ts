import type { OutcomeAction, TmsActionType } from "@prisma/client";
import { z } from "zod";

export const SUPPORTED_LANGUAGES = ["english", "hinglish", "hindi", "tamil"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const SUPPORTED_SCRIPTS = ["latin", "devanagari", "tamil"] as const;
export type SupportedScript = (typeof SUPPORTED_SCRIPTS)[number];

export const GOLD_OUTCOME_ACTIONS = [
  "reattempt",
  "address_update",
  "prepaid",
  "rto",
  "no_reply",
  "close_politely",
  "redirect",
  "no_promise",
  "opt_out",
] as const;
export type GoldOutcomeAction = (typeof GOLD_OUTCOME_ACTIONS)[number];

/**
 * Explicit mapping from model/gold action labels to Prisma OutcomeAction enum.
 * Never silently converts one outcome into another.
 */
export const GOLD_TO_PRISMA_OUTCOME: Record<GoldOutcomeAction, OutcomeAction> = {
  reattempt: "REATTEMPT",
  address_update: "ADDRESS_UPDATE",
  prepaid: "PREPAID",
  rto: "RTO",
  no_reply: "NO_REPLY",
  close_politely: "CLOSE_POLITELY",
  redirect: "REDIRECT",
  no_promise: "NO_PROMISE",
  opt_out: "OPT_OUT",
};

/**
 * Explicit mapping from Prisma OutcomeAction to TMS write action (null = no TMS mutation).
 */
export const OUTCOME_TO_TMS_ACTION: Record<OutcomeAction, TmsActionType | null> = {
  REATTEMPT: "REATTEMPT",
  ADDRESS_UPDATE: "ADDRESS_UPDATE",
  PREPAID: "PREPAID_LINK",
  RTO: "RTO",
  OPT_OUT: "OPT_OUT",
  NO_REPLY: null,
  CLOSE_POLITELY: null,
  REDIRECT: null,
  NO_PROMISE: null,
};

export const agentDecisionSchema = z.object({
  detected_language: z.enum(SUPPORTED_LANGUAGES),
  script: z.enum(SUPPORTED_SCRIPTS),
  intent: z.string().min(1).max(80),
  sentiment: z.enum(["positive", "neutral", "frustrated", "angry", "abusive"]),
  suggested_outcome: z.enum(GOLD_OUTCOME_ACTIONS),
  requested_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  requested_slot: z.enum(["morning", "afternoon", "evening"]).nullable(),
  required_information: z.array(z.string().max(60)).max(8),
  information_complete: z.boolean(),
  customer_confirmation: z.boolean(),
  stop_requested: z.boolean(),
  abusive_content: z.boolean(),
  off_topic: z.boolean(),
  ambiguous_request: z.boolean(),
  needs_human: z.boolean(),
  response_text: z.string().min(1).max(900),
});

export type AgentDecision = z.infer<typeof agentDecisionSchema>;

/**
 * Strict JSON Schema passed to Sarvam V2 `response_format.json_schema`.
 */
export const SARVAM_AGENT_DECISION_JSON_SCHEMA = {
  name: "ndr_agent_decision",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: [
      "detected_language",
      "script",
      "intent",
      "sentiment",
      "suggested_outcome",
      "requested_date",
      "requested_slot",
      "required_information",
      "information_complete",
      "customer_confirmation",
      "stop_requested",
      "abusive_content",
      "off_topic",
      "ambiguous_request",
      "needs_human",
      "response_text",
    ],
    properties: {
      detected_language: { type: "string", enum: [...SUPPORTED_LANGUAGES] },
      script: { type: "string", enum: [...SUPPORTED_SCRIPTS] },
      intent: { type: "string" },
      sentiment: { type: "string", enum: ["positive", "neutral", "frustrated", "angry", "abusive"] },
      suggested_outcome: { type: "string", enum: [...GOLD_OUTCOME_ACTIONS] },
      requested_date: { type: ["string", "null"] },
      requested_slot: { type: ["string", "null"], enum: ["morning", "afternoon", "evening", null] },
      required_information: { type: "array", items: { type: "string" } },
      information_complete: { type: "boolean" },
      customer_confirmation: { type: "boolean" },
      stop_requested: { type: "boolean" },
      abusive_content: { type: "boolean" },
      off_topic: { type: "boolean" },
      ambiguous_request: { type: "boolean" },
      needs_human: { type: "boolean" },
      response_text: { type: "string" },
    },
  },
} as const;

export const sarvamUsageSchema = z.object({
  prompt_tokens: z.number().int().nonnegative(),
  completion_tokens: z.number().int().nonnegative(),
  total_tokens: z.number().int().nonnegative(),
});

export const sarvamChatResponseSchema = z.object({
  id: z.string().optional(),
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        index: z.number().int().optional(),
        message: z.object({
          role: z.string().optional(),
          content: z.string().nullable(),
        }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
  usage: sarvamUsageSchema.optional(),
});

export type SarvamUsage = z.infer<typeof sarvamUsageSchema>;
export type SarvamChatResponse = z.infer<typeof sarvamChatResponseSchema>;
