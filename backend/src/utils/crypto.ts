import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;

function deriveAesKey(rawKey: string): Buffer {
  // Always derive a fixed 32-byte key via SHA-256 so hex, base64, or passphrase secrets work uniformly.
  return crypto.createHash("sha256").update(rawKey, "utf8").digest();
}

export function encryptPii(plaintext: string, encryptionKey: string): Buffer<ArrayBuffer> {
  const key = deriveAesKey(encryptionKey);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Layout: [12-byte IV][16-byte auth tag][ciphertext]
  const combined = Buffer.concat([iv, tag, encrypted]);
  const copy = new Uint8Array(new ArrayBuffer(combined.length));
  copy.set(combined);
  return Buffer.from(copy.buffer);
}

export function decryptPii(payload: Buffer | Uint8Array, encryptionKey: string): string {
  const buf = Buffer.from(payload);
  if (buf.length < IV_BYTES + TAG_BYTES) {
    throw new Error("Encrypted payload is truncated or invalid");
  }
  const key = deriveAesKey(encryptionKey);
  const iv = buf.subarray(0, IV_BYTES);
  const tag = buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = buf.subarray(IV_BYTES + TAG_BYTES);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}

export function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith("91")) {
    return `+${digits}`;
  }
  return `+${digits}`;
}

export function hashPhone(rawPhone: string, pepper: string): string {
  const normalized = normalizeIndianPhone(rawPhone);
  return crypto.createHmac("sha256", pepper).update(normalized, "utf8").digest("hex");
}

export function hashOpaqueToken(token: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(token, "utf8").digest("hex");
}
