export interface HealthResponse {
  status: "ok" | "degraded";
  service: string;
  version: string;
  environment: string;
  uptimeSec: number;
  timestamp: string;
  database: {
    connected: boolean;
    latencyMs: number;
    error?: string;
  };
  sseClients: number;
}

export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown;
    correlationId?: string;
  };
}

export type OpsRole = "ops_agent" | "ops_lead" | "admin";

export interface OpsUser {
  id: string;
  name: string;
  role: OpsRole;
}

export interface OpsOverview {
  totalNdr: number;
  customersContacted: number;
  activeConversations: number;
  resolvedConversations: number;
  reattemptsScheduled: number;
  confirmedRescued: number;
  rtoConfirmed: number;
  rescuePct: number | null;
  reattemptSuccessPct: number | null;
  medianResolutionMinutes: number | null;
  voiceAnswerRatePct: number | null;
  costPerRescuedInr: number | null;
  pricingConfigured: boolean;
  needsHuman: number;
  optedOut: number;
  activeTakeovers: number;
  pendingJobs: number;
  failedWrites: number;
}

export interface AnalyticsSummary {
  ndrByReason: Array<{ reasonCode: string; count: number }>;
  ndrByState: Array<{ state: string; count: number }>;
  shipmentsByDeliveryStatus: Array<{ deliveryStatus: string; count: number }>;
  outcomesByAction: Array<{ action: string; count: number }>;
  languageDistribution: Array<{ language: string; count: number }>;
  voiceByStatus: Array<{ status: string; count: number }>;
  dailyNdrVolume: Array<{ date: string; count: number }>;
  brandPerformance: Array<{ brand: string; total: number; delivered: number; rto: number }>;
  modelUsage: {
    totalCostInr: number | null;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    requests: number;
  };
}

export interface CustomerMessage {
  id: string;
  direction: "INBOUND" | "OUTBOUND";
  senderType: "CUSTOMER" | "AI_AGENT" | "HUMAN_OPERATOR" | "SYSTEM";
  bodyRedacted: string;
  language: string | null;
  createdAt: string;
}

export interface CustomerStatus {
  trackingCode?: string;
  state: string;
  language: string | null;
  script: string | null;
  humanAssisted: boolean;
  localDemoNoTms?: boolean;
  proposedAction: Record<string, unknown> | null;
  outcome: {
    action: string;
    confirmedByCustomer: boolean;
    tmsSynced: boolean;
  } | null;
  availableDatesIst: string[];
  allowedSlots: string[];
  order: {
    brand: string;
    codAmountInr: number;
    city: string;
    deliveryStatus: string;
    reasonCode: string;
  };
}

export interface NdrListItem {
  id: string;
  ndrId: string;
  reasonCode: string;
  courierRemark: string;
  attemptNo: number;
  attemptedAt: string;
  preferredLanguage: string | null;
  state: string;
  resolutionOutcome: string | null;
  updatedAt: string;
  shipment: {
    id: string;
    awb: string;
    brand: string;
    paymentMode: string;
    codAmountInr: number;
    addressCity: string;
    addressPincode: string;
    deliveryStatus: string;
  };
  conversation: {
    id: string;
    state: string;
    controlMode: "AI" | "HUMAN";
    detectedLanguage: string | null;
    humanTakeovers: Array<{ operatorName: string }>;
  } | null;
  voiceCalls: Array<{ status: string; provider: string }>;
}

export interface VoiceCompliance {
  provider: string;
  providerConfig: { valid: boolean; missing: string[] };
  compliance: { allowed: boolean; reasons: string[]; mode: "live_ready" | "mock_only" };
  recordingEnabled: boolean;
  sttModel: string;
  ttsModel: string;
}

export interface VoiceAnalytics {
  callsInitiated: number;
  callsAnswered: number;
  callsFailed: number;
  callsCompleted: number;
  callsOptedOut: number;
  averageDurationSec: number;
  sttDurationSec: number;
  ttsCharacters: number;
  costAvailable: boolean;
  totalCostPaise: number | null;
  confirmedDeliveredShipments: number;
  note: string;
}

export interface VoiceCallRow {
  id: string;
  provider: string;
  providerCallId: string | null;
  providerSubmitStatus: string;
  status: string;
  attemptNo: number;
  languageCode: string | null;
  durationSec: number | null;
  failureReason: string | null;
  costAvailable: boolean;
  initiatedAt: string | null;
  completedAt: string | null;
  shipment?: { awb: string; brand: string; deliveryStatus: string };
}

export interface BrandConfigRow {
  id: string;
  brandCode: string;
  brandName: string;
  displayName: string;
  brandTone: string;
  preferredLanguage: string | null;
  supportedLanguages: string[];
  greetingStyle: string | null;
  conversationStyle: string | null;
  reminderDelayMinutes: number | null;
  allowPrepaidSwitch: boolean;
  allowAddressUpdate: boolean;
  reminderChannel: string;
  voiceFallbackEnabled: boolean;
  voiceAllowedStart: string | null;
  voiceAllowedEnd: string | null;
  voiceSpeakerEnglish: string | null;
  voiceSpeakerHindi: string | null;
  voiceSpeakerTamil: string | null;
  voiceRecordingEnabled: boolean;
  isActive: boolean;
}
