import crypto from "node:crypto";
import { hashOpaqueToken } from "./crypto.js";

// Unambiguous Crockford-like alphabet (no 0/O/1/I)
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/**
 * Deterministically derives a customer-friendly 8-character tracking token
 * (formatted `DLV-XXXX-XXXX`) from `conversationId` using `CUSTOMER_TOKEN_SECRET`.
 *
 * Security notes:
 * - Cannot be guessed from `conversationId` without `CUSTOMER_TOKEN_SECRET`.
 * - Stored hashed in `conversations.tokenHash` via `hashOpaqueToken` for O(1) lookup.
 * - ~40 bits of entropy (32^8 = 1.1 trillion possibilities), paired with strict rate limiting.
 */
export function deriveTrackingCode(conversationId: string, secret: string): string {
  const digest = crypto
    .createHmac("sha256", secret)
    .update(`tracking-code-v1:${conversationId}`, "utf8")
    .digest();

  let chars = "";
  for (let i = 0; i < 8; i += 1) {
    const byte = digest[i] ?? 0;
    chars += ALPHABET[byte % ALPHABET.length] ?? "2";
  }
  return `DLV-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

/**
 * Normalizes user-typed tracking codes (case-insensitive, ignores spaces/dashes,
 * tolerates missing `DLV` prefix).
 */
export function normalizeTrackingCode(raw: string): string | null {
  const cleaned = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const body = cleaned.startsWith("DLV") ? cleaned.slice(3) : cleaned;
  if (body.length !== 8) return null;
  for (const ch of body) {
    if (!ALPHABET.includes(ch)) return null;
  }
  return `DLV-${body.slice(0, 4)}-${body.slice(4, 8)}`;
}

export function hashTrackingCode(normalizedCode: string, secret: string): string {
  return hashOpaqueToken(`tracking:${normalizedCode}`, secret);
}
