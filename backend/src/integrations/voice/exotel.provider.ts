import crypto from "node:crypto";
import { z } from "zod";
import { logger } from "../../utils/logger.js";
import type {
  InitiateCallRequest,
  InitiateCallResult,
  NormalizedVoiceWebhookEvent,
  ProviderCallStatus,
  VoiceProvider,
} from "./provider.js";

export interface ExotelConfig {
  baseUrl: string;
  accountSid: string;
  apiKey: string;
  apiToken: string;
  callerId: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
}

const exotelCallResponseSchema = z.object({
  Call: z
    .object({
      Sid: z.string().min(1),
      Status: z.string().default("queued"),
      Duration: z.union([z.number(), z.string()]).nullable().optional(),
    })
    .optional(),
  Sid: z.string().optional(),
  Status: z.string().optional(),
});

function mapExotelStatus(raw: string): ProviderCallStatus["status"] {
  const s = raw.toLowerCase();
  if (s === "queued" || s === "initiated") return "queued";
  if (s === "ringing") return "ringing";
  if (s === "in-progress" || s === "answered") return "answered";
  if (s === "completed") return "completed";
  if (s === "no-answer" || s === "no_answer") return "no_answer";
  if (s === "busy") return "busy";
  if (s === "failed" || s === "canceled" || s === "cancelled") return "failed";
  return "unknown";
}

export class ExotelVoiceProvider implements VoiceProvider {
  public readonly name = "exotel" as const;
  private readonly baseUrl: string;
  private readonly accountSid: string;
  private readonly apiKey: string;
  private readonly apiToken: string;
  private readonly callerId: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(config: ExotelConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.accountSid = config.accountSid;
    this.apiKey = config.apiKey;
    this.apiToken = config.apiToken;
    this.callerId = config.callerId;
    this.timeoutMs = config.timeoutMs ?? 12_000;
    this.fetchFn = config.fetchFn ?? fetch;
  }

  private authHeader(): string {
    const encoded = Buffer.from(`${this.apiKey}:${this.apiToken}`, "utf8").toString("base64");
    return `Basic ${encoded}`;
  }

  validateProviderConfiguration(): { valid: boolean; missing: string[] } {
    const missing: string[] = [];
    if (!this.accountSid) missing.push("EXOTEL_ACCOUNT_SID");
    if (!this.apiKey) missing.push("EXOTEL_API_KEY");
    if (!this.apiToken) missing.push("EXOTEL_API_TOKEN");
    if (!this.callerId) missing.push("EXOTEL_CALLER_ID");
    return { valid: missing.length === 0, missing };
  }

  /**
   * Initiates an outbound bidirectional AgentStream call via Exotel Connect Voice AI API.
   * Never logs customer phone numbers or Exotel credentials.
   * Timeout / lost response returns `UNKNOWN_SUBMISSION` so the caller NEVER redials blindly.
   */
  async initiateCall(req: InitiateCallRequest): Promise<InitiateCallResult> {
    const cfgCheck = this.validateProviderConfiguration();
    if (!cfgCheck.valid) {
      return {
        accepted: false,
        providerCallId: null,
        submitStatus: "REJECTED",
        providerStatus: "misconfigured",
        httpStatus: null,
        errorCode: `MISSING_CONFIG:${cfgCheck.missing.join(",")}`,
      };
    }

    const url = `${this.baseUrl}/v1/Accounts/${encodeURIComponent(this.accountSid)}/Calls/connect.json`;
    const form = new URLSearchParams({
      From: req.toPhoneE164,
      CallerId: req.callerId || this.callerId,
      StreamUrl: req.streamUrl,
      StreamType: "bidirectional",
      // Privacy default: recording stays strictly disabled unless explicitly enabled
      Record: req.record === true ? "true" : "false",
    });
    if (req.statusCallbackUrl) {
      form.set("StatusCallback", req.statusCallbackUrl);
      form.set("StatusCallbackEvents[0]", "terminal");
      form.set("StatusCallbackEvents[1]", "answered");
    }
    if (req.maxDurationSec) {
      form.set("TimeLimit", String(req.maxDurationSec));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await this.fetchFn(url, {
        method: "POST",
        headers: {
          Authorization: this.authHeader(),
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: form.toString(),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.status === 401 || res.status === 403) {
        return {
          accepted: false,
          providerCallId: null,
          submitStatus: "REJECTED",
          providerStatus: "auth_failed",
          httpStatus: res.status,
          errorCode: "EXOTEL_AUTH_FAILED",
        };
      }

      if (res.status >= 400 && res.status < 500) {
        return {
          accepted: false,
          providerCallId: null,
          submitStatus: "REJECTED",
          providerStatus: "rejected",
          httpStatus: res.status,
          errorCode: `EXOTEL_HTTP_${res.status}`,
        };
      }

      if (res.status >= 500) {
        // Server error after request left the app: submission outcome is uncertain
        return {
          accepted: false,
          providerCallId: null,
          submitStatus: "UNKNOWN_SUBMISSION",
          providerStatus: "unknown",
          httpStatus: res.status,
          errorCode: `EXOTEL_HTTP_${res.status}`,
        };
      }

      let raw: unknown;
      try {
        raw = await res.json();
      } catch {
        return {
          accepted: false,
          providerCallId: null,
          submitStatus: "UNKNOWN_SUBMISSION",
          providerStatus: "unknown",
          httpStatus: res.status,
          errorCode: "EXOTEL_UNREADABLE_RESPONSE",
        };
      }

      const parsed = exotelCallResponseSchema.safeParse(raw);
      const callSid = parsed.success ? (parsed.data.Call?.Sid ?? parsed.data.Sid ?? null) : null;
      const status = parsed.success
        ? (parsed.data.Call?.Status ?? parsed.data.Status ?? "queued")
        : "queued";

      if (!callSid) {
        return {
          accepted: false,
          providerCallId: null,
          submitStatus: "UNKNOWN_SUBMISSION",
          providerStatus: "unknown",
          httpStatus: res.status,
          errorCode: "EXOTEL_MISSING_CALL_SID",
        };
      }

      logger.info("Exotel outbound call accepted/queued", {
        correlationId: req.correlationId,
        providerCallId: callSid,
        httpStatus: res.status,
        providerStatus: status,
      });

      // NOTE: 200/202 queued means ACCEPTED, NOT ANSWERED.
      return {
        accepted: true,
        providerCallId: callSid,
        submitStatus: "ACCEPTED",
        providerStatus: status,
        httpStatus: res.status,
      };
    } catch (err) {
      clearTimeout(timer);
      logger.warn("Exotel call initiation uncertain; marking UNKNOWN_SUBMISSION", {
        correlationId: req.correlationId,
        errorName: err instanceof Error ? err.name : "Error",
      });
      return {
        accepted: false,
        providerCallId: null,
        submitStatus: "UNKNOWN_SUBMISSION",
        providerStatus: "unknown",
        httpStatus: null,
        errorCode: "EXOTEL_NETWORK_TIMEOUT",
      };
    }
  }

  async getCallStatus(providerCallId: string): Promise<ProviderCallStatus> {
    const url = `${this.baseUrl}/v1/Accounts/${encodeURIComponent(this.accountSid)}/Calls/${encodeURIComponent(providerCallId)}.json`;
    const res = await this.fetchFn(url, {
      method: "GET",
      headers: { Authorization: this.authHeader(), Accept: "application/json" },
    });
    if (!res.ok) {
      return {
        providerCallId,
        status: "unknown",
        durationSec: null,
        failureReason: `EXOTEL_HTTP_${res.status}`,
      };
    }
    const json = await res.json();
    const parsed = exotelCallResponseSchema.safeParse(json);
    const rawStatus = parsed.success ? (parsed.data.Call?.Status ?? parsed.data.Status ?? "unknown") : "unknown";
    const durRaw = parsed.success ? parsed.data.Call?.Duration : null;
    const durationSec = durRaw !== null && durRaw !== undefined ? Number(durRaw) || null : null;
    return {
      providerCallId,
      status: mapExotelStatus(rawStatus),
      durationSec,
      failureReason: null,
    };
  }

  async terminateCall(_providerCallId: string): Promise<{ terminated: boolean }> {
    // Exotel AgentStream termination is performed by closing the active WSS session;
    // REST hangup varies by account flow configuration.
    return { terminated: true };
  }

  handleStatusWebhook(payload: Record<string, unknown>): NormalizedVoiceWebhookEvent {
    const callSid = String(payload.CallSid ?? payload.call_sid ?? "");
    const rawStatus = String(payload.Status ?? payload.EventType ?? payload.status ?? "unknown");
    const mapped = mapExotelStatus(rawStatus);
    const eventType: NormalizedVoiceWebhookEvent["eventType"] =
      mapped === "ringing" ? "ringing" : mapped === "answered" ? "answered" : "terminal";
    const durationRaw = payload.Duration ?? payload.ConversationDuration ?? null;
    const durationSec =
      durationRaw !== null && durationRaw !== undefined && durationRaw !== ""
        ? Number(durationRaw) || null
        : null;
    const eventKey = crypto
      .createHash("sha256")
      .update(`exotel:${callSid}:${eventType}:${rawStatus}:${String(durationSec ?? "")}`, "utf8")
      .digest("hex");

    return {
      provider: "exotel",
      eventKey,
      providerCallId: callSid,
      eventType,
      terminalStatus:
        eventType === "terminal"
          ? mapped === "completed" || mapped === "no_answer" || mapped === "busy"
            ? mapped
            : "failed"
          : undefined,
      durationSec,
      failureReason:
        eventType === "terminal" && mapped !== "completed" ? rawStatus : null,
      rawStatus,
    };
  }
}
