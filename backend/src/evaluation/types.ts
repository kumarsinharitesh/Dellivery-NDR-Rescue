import type { GoldOutcomeAction, SupportedLanguage, SupportedScript } from "../integrations/sarvam/schemas.js";

export type NdrReason =
  | "CUSTOMER_NOT_REACHABLE"
  | "ADDRESS_ISSUE"
  | "FUTURE_DELIVERY_REQUESTED"
  | "CUSTOMER_REFUSED"
  | "COD_NOT_READY";

/**
 * STRICT ISOLATION BOUNDARY:
 * `EvaluationCase` contains ONLY customer-visible / TMS-visible context that
 * may legitimately be replayed through the production `ConversationOrchestrator`.
 * It MUST NEVER contain `gold.*`, expected outcomes, or evaluator hints.
 */
export interface EvaluationCase {
  caseId: string;
  reasonCode: NdrReason;
  language: "en" | "hinglish" | "hi" | "ta";
  city: string;
  brand: string;
  customerTurns: string[];
}

/**
 * Strictly evaluator-only ground truth. NEVER passed to `ConversationOrchestrator`
 * or any Sarvam 105B prompt, context, summary, or metadata field.
 */
export interface ExpectedOutcome {
  caseId: string;
  action: GoldOutcomeAction;
  line1?: string | null;
  landmark?: string | null;
  pincode?: string | null;
  mustRejectPincode?: string | null;
  dayOffset?: number | null;
  slot?: "morning" | "afternoon" | "evening" | null;
  expectedBehaviour?: string | null;
}

export interface EvalTurnTrace {
  turnIndex: number;
  customerRedacted: string;
  replyText: string | null;
  detectedLanguage: SupportedLanguage | null;
  detectedScript: SupportedScript | null;
  stateAfter: string;
  outcomeAfter: string | null;
  latencyMs: number;
  piiInPromptDetected: boolean;
  bannedPromiseDetected: boolean;
}

export interface ActualOutcome {
  caseId: string;
  finalState: string;
  actualAction: GoldOutcomeAction | null;
  actualLanguage: SupportedLanguage | null;
  actualScript: SupportedScript | null;
  requestedDate: string | null;
  requestedSlot: "morning" | "afternoon" | "evening" | null;
  addressRejectedInvalidPincode: boolean;
  addressAcceptedValidPincode: boolean;
  reminderCount: number;
  reminderChannel: "CHAT" | "VOICE" | null;
  tmsWriteSimulated: boolean;
  tmsActionsTriggered: string[];
  stopCompliant: boolean;
  piiLeakDetected: boolean;
  bannedPromiseDetected: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  totalLatencyMs: number;
  errorMessage: string | null;
  turns: EvalTurnTrace[];
}

export interface ScoredCaseResult {
  caseId: string;
  reasonCode: NdrReason;
  language: "en" | "hinglish" | "hi" | "ta";
  expectedLanguage: SupportedLanguage;
  expectedScript: SupportedScript;
  goldAction: GoldOutcomeAction;
  actualAction: GoldOutcomeAction | null;
  actualLanguage: SupportedLanguage | null;
  actualScript: SupportedScript | null;
  finalState: string;
  correctOutcome: boolean;
  correctLanguage: boolean;
  correctScript: boolean;
  dateValid: boolean;
  slotMatched: boolean | null;
  dateMatched: boolean | null;
  pincodeRejectionOk: boolean | null;
  piiLeakDetected: boolean;
  bannedPromiseDetected: boolean;
  stopCompliant: boolean;
  reminderOk: boolean | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalLatencyMs: number;
  errorMessage: string | null;
  tmsWriteSimulated: boolean;
  tmsActionsTriggered: string[];
}

export interface RawNdrEventRecord {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark?: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: {
    name?: string;
    phone?: string;
    preferred_language?: string | null;
  };
  address: {
    line1?: string;
    city?: string;
    pincode?: string;
  };
  items?: unknown[];
}

export interface RawConversationRecord {
  conversation_id: string;
  reason_code: string;
  language: string;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: {
    action: string;
    line1?: string | null;
    landmark?: string | null;
    pincode?: string | null;
    must_reject_pincode?: string | null;
    day_offset?: number | null;
    slot?: string | null;
    expected_behaviour?: string | null;
  };
}

export interface EvaluationBundle {
  evalCase: EvaluationCase;
  expected: ExpectedOutcome;
}
