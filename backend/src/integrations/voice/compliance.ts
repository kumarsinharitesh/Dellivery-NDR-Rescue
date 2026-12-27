import type { BrandConfig } from "@prisma/client";
import { getEnv, type EnvConfig } from "../../config/env.js";

export interface ComplianceCheckResult {
  allowed: boolean;
  reasons: string[];
  mode: "live_ready" | "mock_only";
}

function getCurrentIstMinutes(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function parseHHMM(value: string | null | undefined): number | null {
  if (!value || !/^\d{2}:\d{2}$/.test(value)) return null;
  const [hh, mm] = value.split(":");
  const h = Number(hh);
  const m = Number(mm);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/**
 * Operational TRAI 1601-series telecom compliance gate.
 * Live Indian outbound calls remain BLOCKED unless every legal, provider,
 * caller-ID, public-URL, and calling-window prerequisite is explicitly satisfied.
 */
export function evaluateVoiceComplianceGate(options: {
  env?: EnvConfig;
  brandConfig?: BrandConfig | null;
  now?: Date;
  checkCallingWindow?: boolean;
}): ComplianceCheckResult {
  const env = options.env ?? getEnv();
  const reasons: string[] = [];

  if (env.VOICE_PROVIDER !== "exotel") {
    return { allowed: false, reasons: ["VOICE_PROVIDER_IS_MOCK"], mode: "mock_only" };
  }
  if (!env.VOICE_FALLBACK_ENABLED) {
    reasons.push("VOICE_FALLBACK_DISABLED");
  }
  if (!env.VOICE_LEGAL_ENTITY_VERIFIED) {
    reasons.push("LEGAL_ENTITY_NOT_VERIFIED");
  }
  if (!env.VOICE_PROVIDER_APPROVED) {
    reasons.push("PROVIDER_APPROVAL_MISSING");
  }
  if (!env.VOICE_CALLER_ID_1601_VERIFIED) {
    reasons.push("CALLER_ID_1601_NOT_VERIFIED");
  }
  if (!env.EXOTEL_ACCOUNT_SID || !env.EXOTEL_API_KEY || !env.EXOTEL_API_TOKEN || !env.EXOTEL_CALLER_ID) {
    reasons.push("EXOTEL_CREDENTIALS_OR_CALLER_ID_MISSING");
  }
  if (!env.VOICE_STREAM_PUBLIC_URL || !env.VOICE_STREAM_PUBLIC_URL.startsWith("wss://")) {
    reasons.push("PUBLIC_WSS_STREAM_URL_MISSING");
  }
  if (!env.VOICE_CALLBACK_PUBLIC_URL || !env.VOICE_CALLBACK_PUBLIC_URL.startsWith("https://")) {
    reasons.push("PUBLIC_HTTPS_CALLBACK_URL_MISSING");
  }

  const startStr = options.brandConfig?.voiceAllowedStart ?? env.VOICE_ALLOWED_START;
  const endStr = options.brandConfig?.voiceAllowedEnd ?? env.VOICE_ALLOWED_END;
  const startMin = parseHHMM(startStr);
  const endMin = parseHHMM(endStr);

  if (startMin === null || endMin === null || startMin >= endMin) {
    reasons.push("CALLING_WINDOW_NOT_CONFIGURED");
  } else if (options.checkCallingWindow !== false) {
    const currentMin = getCurrentIstMinutes(options.now);
    if (currentMin < startMin || currentMin > endMin) {
      reasons.push("OUTSIDE_PERMITTED_CALLING_WINDOW");
    }
  }

  if (reasons.length > 0) {
    return { allowed: false, reasons, mode: "mock_only" };
  }
  return { allowed: true, reasons: [], mode: "live_ready" };
}
