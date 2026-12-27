import { z } from "zod";
import { BadRequestError } from "../utils/errors.js";

export const reattemptSlots = ["morning", "afternoon", "evening"] as const;
export type ReattemptSlot = (typeof reattemptSlots)[number];

export const reattemptInputSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format"),
  slot: z.enum(reattemptSlots),
  note: z.string().trim().min(1, "Note is required").max(250),
});

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function getIstDateParts(now: Date = new Date()): {
  dateStr: string;
  dayOfWeek: number;
  epochDay: number;
} {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth();
  const day = ist.getUTCDate();
  const dayOfWeek = ist.getUTCDay();
  const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const epochDay = Math.floor(Date.UTC(year, month, day) / 86_400_000);
  return { dateStr, dayOfWeek, epochDay };
}

function parseDateStringStrict(dateStr: string): { epochDay: number; dayOfWeek: number } {
  const [yStr, mStr, dStr] = dateStr.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new BadRequestError(`Invalid calendar date: ${dateStr}`);
  }
  return {
    epochDay: Math.floor(dt.getTime() / 86_400_000),
    dayOfWeek: dt.getUTCDay(),
  };
}

/**
 * Authoritative backend re-attempt policy validator (Asia/Kolkata):
 * - Date must be today through 3 days ahead (IST)
 * - Sundays are strictly prohibited
 * - Slot must be morning | afternoon | evening
 */
export function validateReattemptRequest(
  input: unknown,
  now: Date = new Date(),
): { date: string; slot: ReattemptSlot; note: string } {
  const parsed = reattemptInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new BadRequestError(
      "Invalid re-attempt request",
      parsed.error.flatten().fieldErrors,
    );
  }

  const todayIst = getIstDateParts(now);
  const requested = parseDateStringStrict(parsed.data.date);
  const dayOffset = requested.epochDay - todayIst.epochDay;

  if (dayOffset < 0) {
    throw new BadRequestError(
      `Re-attempt date ${parsed.data.date} is in the past (IST today is ${todayIst.dateStr}).`,
    );
  }
  if (dayOffset > 3) {
    throw new BadRequestError(
      `Re-attempt date ${parsed.data.date} exceeds the maximum 3-day window (IST today is ${todayIst.dateStr}).`,
    );
  }
  if (requested.dayOfWeek === 0) {
    throw new BadRequestError(
      `Re-attempt date ${parsed.data.date} falls on a Sunday; Sunday deliveries are prohibited.`,
    );
  }

  return parsed.data;
}

function epochDayToIso(epochDay: number): string {
  return new Date(epochDay * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Generates backend-authoritative valid re-attempt quick-reply dates (IST, today..+3, no Sundays).
 */
export function getQuickReplyDatesIst(now: Date = new Date()): string[] {
  const today = getIstDateParts(now);
  const valid: string[] = [];
  for (let offset = 0; offset <= 3; offset += 1) {
    const dt = new Date((today.epochDay + offset) * 86_400_000);
    if (dt.getUTCDay() !== 0) {
      valid.push(dt.toISOString().slice(0, 10));
    }
  }
  return valid;
}

/**
 * Deterministically resolves common multilingual relative date expressions in Asia/Kolkata.
 * Returns null when ambiguous or Sunday (caller must clarify with customer).
 */
export function resolveRelativeIstDate(
  customerText: string,
  now: Date = new Date(),
): { date: string | null; isSundayRequested: boolean; dayOffset: number | null } {
  const lower = customerText.toLowerCase();
  const today = getIstDateParts(now);

  let offset: number | null = null;
  if (/(day after tomorrow|\bparso\b|परसों|நாளை மறுநாள்)/i.test(lower)) {
    offset = 2;
  } else if (/(\btomorrow\b|\bkal\b|कल|நாளை)/i.test(lower)) {
    offset = 1;
  } else if (/(\btoday\b|\baaj\b|आज|இன்று)/i.test(lower)) {
    offset = 0;
  }

  if (offset === null) {
    return { date: null, isSundayRequested: false, dayOffset: null };
  }

  const target = new Date((today.epochDay + offset) * 86_400_000);
  if (target.getUTCDay() === 0) {
    return { date: null, isSundayRequested: true, dayOffset: offset };
  }
  return { date: epochDayToIso(today.epochDay + offset), isSundayRequested: false, dayOffset: offset };
}

/**
 * Hard guard against LLM historical/hallucinated dates (e.g. 2023-12-25, 2020-01-01, 2024-01-01).
 * Never lets an invalid date pass to customers or TMS writes.
 */
export function sanitizeModelProposedDate(
  modelDate: string | null | undefined,
  customerText: string,
  now: Date = new Date(),
): { date: string | null; rejectedReason: string | null } {
  const relative = resolveRelativeIstDate(customerText, now);
  if (relative.isSundayRequested) {
    return { date: null, rejectedReason: "SUNDAY_PROHIBITED" };
  }
  if (relative.date) {
    // Deterministic relative resolution always beats hallucinated LLM dates
    return { date: relative.date, rejectedReason: null };
  }

  if (!modelDate) {
    return { date: null, rejectedReason: null };
  }

  try {
    const today = getIstDateParts(now);
    const parsed = parseDateStringStrict(modelDate);
    const diff = parsed.epochDay - today.epochDay;
    if (diff < 0) return { date: null, rejectedReason: "HISTORICAL_OR_PAST_DATE" };
    if (diff > 3) return { date: null, rejectedReason: "BEYOND_3_DAY_WINDOW" };
    if (parsed.dayOfWeek === 0) return { date: null, rejectedReason: "SUNDAY_PROHIBITED" };
    return { date: modelDate, rejectedReason: null };
  } catch {
    return { date: null, rejectedReason: "INVALID_DATE_FORMAT" };
  }
}
