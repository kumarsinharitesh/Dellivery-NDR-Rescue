import crypto from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import type {
  InitiateCallRequest,
  InitiateCallResult,
  NormalizedVoiceWebhookEvent,
  ProviderCallStatus,
  VoiceProvider,
} from "./provider.js";

/**
 * Safe mock provider used by default in dev and all automated tests.
 * NEVER dials any real telephone number or claims real carrier delivery.
 */
export class MockVoiceProvider implements VoiceProvider {
  public readonly name = "mock" as const;
  private readonly calls = new Map<string, ProviderCallStatus>();

  validateProviderConfiguration(): { valid: boolean; missing: string[] } {
    return { valid: true, missing: [] };
  }

  async initiateCall(_req: InitiateCallRequest): Promise<InitiateCallResult> {
    const providerCallId = `mock_call_${uuidv4().slice(0, 12)}`;
    this.calls.set(providerCallId, {
      providerCallId,
      status: "queued",
      durationSec: null,
      failureReason: null,
    });
    return {
      accepted: true,
      providerCallId,
      submitStatus: "ACCEPTED",
      providerStatus: "queued",
      httpStatus: 202,
    };
  }

  async getCallStatus(providerCallId: string): Promise<ProviderCallStatus> {
    return (
      this.calls.get(providerCallId) ?? {
        providerCallId,
        status: "unknown",
        durationSec: null,
        failureReason: null,
      }
    );
  }

  async terminateCall(providerCallId: string): Promise<{ terminated: boolean }> {
    const existing = this.calls.get(providerCallId);
    if (existing) {
      this.calls.set(providerCallId, { ...existing, status: "completed" });
    }
    return { terminated: true };
  }

  handleStatusWebhook(payload: Record<string, unknown>): NormalizedVoiceWebhookEvent {
    const providerCallId = String(payload.CallSid ?? payload.providerCallId ?? "mock");
    const rawStatus = String(payload.Status ?? "completed");
    const eventType: NormalizedVoiceWebhookEvent["eventType"] =
      rawStatus === "ringing" ? "ringing" : rawStatus === "answered" ? "answered" : "terminal";
    return {
      provider: "mock",
      eventKey: crypto
        .createHash("sha256")
        .update(`mock:${providerCallId}:${eventType}:${rawStatus}`, "utf8")
        .digest("hex"),
      providerCallId,
      eventType,
      terminalStatus:
        eventType === "terminal"
          ? rawStatus === "no-answer" || rawStatus === "no_answer"
            ? "no_answer"
            : rawStatus === "busy"
              ? "busy"
              : rawStatus === "failed"
                ? "failed"
                : "completed"
          : undefined,
      durationSec: payload.Duration ? Number(payload.Duration) || null : null,
      failureReason: eventType === "terminal" && rawStatus !== "completed" ? rawStatus : null,
      rawStatus,
    };
  }
}
