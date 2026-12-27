export type VoiceProviderName = "mock" | "exotel";

export interface InitiateCallRequest {
  logicalReminderKey: string;
  toPhoneE164: string;
  callerId: string;
  streamUrl: string;
  statusCallbackUrl?: string;
  record?: boolean;
  maxDurationSec?: number;
  correlationId?: string;
}

export interface InitiateCallResult {
  accepted: boolean;
  providerCallId: string | null;
  submitStatus: "ACCEPTED" | "UNKNOWN_SUBMISSION" | "REJECTED";
  providerStatus: string;
  httpStatus: number | null;
  errorCode?: string;
}

export interface ProviderCallStatus {
  providerCallId: string;
  status: "queued" | "ringing" | "answered" | "completed" | "no_answer" | "busy" | "failed" | "unknown";
  durationSec: number | null;
  failureReason: string | null;
}

export interface NormalizedVoiceWebhookEvent {
  provider: VoiceProviderName;
  eventKey: string;
  providerCallId: string;
  eventType: "ringing" | "answered" | "terminal";
  terminalStatus?: "completed" | "no_answer" | "busy" | "failed";
  durationSec?: number | null;
  failureReason?: string | null;
  rawStatus: string;
}

export interface VoiceProvider {
  readonly name: VoiceProviderName;
  validateProviderConfiguration(): { valid: boolean; missing: string[] };
  initiateCall(req: InitiateCallRequest): Promise<InitiateCallResult>;
  getCallStatus(providerCallId: string): Promise<ProviderCallStatus>;
  terminateCall(providerCallId: string): Promise<{ terminated: boolean }>;
  handleStatusWebhook(payload: Record<string, unknown>): NormalizedVoiceWebhookEvent;
}
