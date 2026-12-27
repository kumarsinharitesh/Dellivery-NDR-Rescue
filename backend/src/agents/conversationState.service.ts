import type { ConversationState } from "@prisma/client";
import { ConflictError } from "../utils/errors.js";

const ALLOWED_TRANSITIONS: Record<ConversationState, readonly ConversationState[]> = {
  CREATED: ["ACTIVE", "OPTED_OUT", "NEEDS_HUMAN", "CLOSED"],
  ACTIVE: [
    "WAITING_CUSTOMER",
    "COLLECTING_INFO",
    "COLLECTING_ADDRESS",
    "COLLECTING_SLOT",
    "AWAITING_CONFIRMATION",
    "NEEDS_HUMAN",
    "CLOSED",
    "OPTED_OUT",
  ],
  WAITING_CUSTOMER: [
    "WAITING_CUSTOMER",
    "COLLECTING_INFO",
    "COLLECTING_ADDRESS",
    "COLLECTING_SLOT",
    "AWAITING_CONFIRMATION",
    "NEEDS_HUMAN",
    "CLOSED",
    "OPTED_OUT",
  ],
  COLLECTING_INFO: [
    "COLLECTING_INFO",
    "COLLECTING_ADDRESS",
    "COLLECTING_SLOT",
    "AWAITING_CONFIRMATION",
    "NEEDS_HUMAN",
    "CLOSED",
    "OPTED_OUT",
  ],
  COLLECTING_ADDRESS: [
    "COLLECTING_ADDRESS",
    "AWAITING_CONFIRMATION",
    "NEEDS_HUMAN",
    "CLOSED",
    "OPTED_OUT",
  ],
  COLLECTING_SLOT: [
    "COLLECTING_SLOT",
    "AWAITING_CONFIRMATION",
    "NEEDS_HUMAN",
    "CLOSED",
    "OPTED_OUT",
  ],
  AWAITING_CONFIRMATION: [
    "AWAITING_CONFIRMATION",
    "COLLECTING_INFO",
    "COLLECTING_ADDRESS",
    "COLLECTING_SLOT",
    "PROCESSING_TMS",
    "NEEDS_HUMAN",
    "CLOSED",
    "OPTED_OUT",
  ],
  PROCESSING_TMS: ["PROCESSING_TMS", "RECONCILING", "RESOLVED", "NEEDS_HUMAN", "OPTED_OUT"],
  RECONCILING: ["RECONCILING", "RESOLVED", "NEEDS_HUMAN", "OPTED_OUT"],
  RESOLVED: [],
  NEEDS_HUMAN: ["WAITING_CUSTOMER", "COLLECTING_INFO", "PROCESSING_TMS", "RESOLVED", "CLOSED", "OPTED_OUT"],
  CLOSED: [],
  OPTED_OUT: [],
};

export function canTransitionState(from: ConversationState, to: ConversationState): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertValidStateTransition(from: ConversationState, to: ConversationState): void {
  if (!canTransitionState(from, to)) {
    throw new ConflictError(`Invalid conversation state transition: ${from} -> ${to}`);
  }
}

export function isTerminalConversationState(state: ConversationState): boolean {
  return state === "RESOLVED" || state === "CLOSED" || state === "OPTED_OUT";
}
