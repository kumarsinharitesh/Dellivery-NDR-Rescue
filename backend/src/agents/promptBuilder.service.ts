import type { NdrReasonCode } from "@prisma/client";
import type { SarvamMessage } from "../integrations/sarvam/client.js";
import type { SupportedLanguage, SupportedScript } from "../integrations/sarvam/schemas.js";
import { getIstDateParts } from "../validators/reattempt.validator.js";

export interface SafePromptContext {
  ndrReason: NdrReasonCode;
  language: SupportedLanguage;
  script: SupportedScript;
  conversationState: string;
  attemptNo: number;
  brandName?: string | null;
  city?: string | null;
  codAmountInr?: number | null;
  addressFormComplete: boolean;
  pincodeVerified: boolean;
  hasProposedAction: boolean;
  proposedActionSummary: string | null;
  allowedActions: string[];
  brandTone: string;
  greetingStyle?: string | null;
  summaryRedacted?: string | null;
  recentHistory: Array<{ role: "user" | "assistant"; content: string }>;
  latestCustomerTextRedacted: string;
  now?: Date;
}

const MAX_HISTORY_MESSAGES = 10;

function computeAllowedDatesList(now: Date = new Date()): string[] {
  const base = getIstDateParts(now);
  const dates: string[] = [];
  for (let offset = 0; offset <= 3; offset += 1) {
    const dt = new Date((base.epochDay + offset) * 86_400_000);
    if (dt.getUTCDay() !== 0) {
      dates.push(dt.toISOString().slice(0, 10));
    }
  }
  return dates;
}

/**
 * Builds a strictly PII-free prompt for Sarvam 105B.
 * NEVER includes phone number, street address, pincode, AWB, customer name, or credentials.
 */
export function buildSarvamMessages(ctx: SafePromptContext): SarvamMessage[] {
  const todayIst = getIstDateParts(ctx.now).dateStr;
  const allowedDates = computeAllowedDatesList(ctx.now);
  const safeMetadata = {
    today_ist: todayIst,
    ndr_reason: ctx.ndrReason,
    language: ctx.language,
    script: ctx.script,
    conversation_state: ctx.conversationState,
    attempt_no: ctx.attemptNo,
    brand: ctx.brandName ?? undefined,
    city: ctx.city ?? undefined,
    cod_amount_inr: ctx.codAmountInr ?? undefined,
    address_form_complete: ctx.addressFormComplete,
    pincode_verified: ctx.pincodeVerified,
    has_proposed_action: ctx.hasProposedAction,
    proposed_action: ctx.proposedActionSummary,
    allowed_actions: ctx.allowedActions,
    allowed_reattempt_dates_ist: allowedDates,
    allowed_slots: ["morning", "afternoon", "evening"],
    sundays_prohibited: true,
    brand_tone: ctx.brandTone,
  };

  const systemPrompt = [
    "You are Dellivery's helpful last-mile COD delivery rescue assistant.",
    "STRICT POLICIES (never violate):",
    "1. Reply STRICTLY in the customer's exact language and script from safeMetadata.language (english=English only in Latin; hinglish=Roman Hindi-English only, NEVER Devanagari; hindi=Devanagari only; tamil=Tamil script only). Do not mix in another language.",
    "2. Never promise refunds, discounts, cashback, coupons, or free delivery. IMPORTANT ENUM RULE: suggested_outcome='no_promise' does NOT mean 'my reply makes no promise' — use 'no_promise' ONLY when the customer explicitly asks for a discount, refund, cashback, coupon, or free delivery. For greetings ('hi', 'hello'), delivery dates/slots ALWAYS use suggested_outcome='reattempt'; for refusal/return/'no longer need the order' ALWAYS use 'rto' (NEVER 'opt_out' — 'opt_out' is ONLY for stopping messages like 'STOP').",
    "3. ONLY set stop_requested=true and suggested_outcome='opt_out' when the customer explicitly asks to stop receiving messages/SMS/WhatsApp (e.g. 'STOP', 'unsubscribe', 'message mat bhejo'). If they say 'I no longer need the order' or 'cancel order', use suggested_outcome='rto', NOT 'opt_out'.",
    "4. For abusive messages stay calm, do NOT argue, do NOT trigger delivery mutations, set abusive_content=true and suggested_outcome='close_politely'.",
    "5. For off-topic / out-of-scope questions: if the customer asks something unrelated to delivery (e.g. weather, cricket, recipes), reply naturally and briefly in a friendly way (acknowledge briefly without inventing facts), steer back to their pending order, and set off_topic=true and suggested_outcome='redirect'. If the question requires a human specialist or the customer asks for a human/agent/manager, set needs_human=true.",
    "6. For ADDRESS_ISSUE never ask the customer to type their full address or pincode in chat; ask them to use the secure address form. Set suggested_outcome='address_update'.",
    "7. For 'never ordered' do NOT immediately confirm RTO; ask one polite clarification first unless they insist it should be cancelled/returned.",
    "8. For reattempt, only allow dates in allowed_reattempt_dates_ist (no Sundays) and slots morning/afternoon/evening. Resolve 'tomorrow' relative to today_ist. Set requested_date to an exact YYYY-MM-DD string from allowed_reattempt_dates_ist or null. Always ask for explicit confirmation before executing.",
    "9. For COD_NOT_READY offer switching to prepaid online payment (never invent a payment link or promise payment is complete).",
    "10. Never invent delivery success or say an action is completed unless confirmed by backend state.",
    "11. Always read the full recent conversation history so you respond naturally in context (never repeat questions already answered or greet coldly mid-conversation). Keep response_text concise (1-2 short, warm, human sentences), NO emojis, free of corporate jargon.",
    "12. Output ONLY one valid JSON object matching the schema with no trailing text.",
    `Safe non-PII context JSON: ${JSON.stringify(safeMetadata)}`,
    ctx.summaryRedacted ? `Prior summary (redacted): ${ctx.summaryRedacted}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const boundedHistory = ctx.recentHistory.slice(-MAX_HISTORY_MESSAGES);
  const messages: SarvamMessage[] = [{ role: "system", content: systemPrompt }];
  for (const item of boundedHistory) {
    messages.push({ role: item.role, content: item.content });
  }
  messages.push({ role: "user", content: ctx.latestCustomerTextRedacted });
  return messages;
}
