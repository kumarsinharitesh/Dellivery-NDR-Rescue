import type {
  AnalyticsSummary,
  ApiErrorPayload,
  BrandConfigRow,
  CustomerMessage,
  CustomerStatus,
  HealthResponse,
  NdrListItem,
  OpsOverview,
  OpsRole,
  OpsUser,
  VoiceAnalytics,
  VoiceCallRow,
  VoiceCompliance,
} from "../types/api";

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly correlationId?: string;

  constructor(status: number, code: string, message: string, correlationId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.correlationId = correlationId;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...init?.headers,
    },
  });

  if (!response.ok) {
    let payload: ApiErrorPayload | null = null;
    try {
      payload = (await response.json()) as ApiErrorPayload;
    } catch {
      // non-JSON
    }
    throw new ApiClientError(
      response.status,
      payload?.error?.code ?? "REQUEST_FAILED",
      payload?.error?.message ?? `Request failed (${response.status})`,
      payload?.error?.correlationId,
    );
  }

  return (await response.json()) as T;
}

function authHeader(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

function qs(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      search.set(key, String(value));
    }
  }
  const str = search.toString();
  return str ? `?${str}` : "";
}

export const apiClient = {
  getHealth: () => requestJson<HealthResponse>("/health"),

  lookupConversationByToken: (trackingCode: string) =>
    requestJson<{ trackingCode: string; state: string; customerToken: string }>(
      "/api/v1/conversations/lookup",
      {
        method: "POST",
        body: JSON.stringify({ trackingCode }),
      },
    ),

  // Development-only one-click demo conversation launcher (404 in production)
  createDemoConversation: (body?: { reasonCode?: string; language?: string }) =>
    requestJson<{
      mode: "TMS_SANDBOX" | "LOCAL_SYNTHETIC_NO_TMS";
      awb: string;
      ndrId: string;
      ndrEventId: string;
      conversationId: string;
      reasonCode: string;
      language: string;
      state: string;
      customerToken: string;
    }>("/api/v1/conversations/demo", {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  startConversationForNdr: (token: string, ndrEventId: string) =>
    requestJson<{
      conversationId: string;
      state: string;
      created: boolean;
      customerToken: string;
    }>("/api/v1/conversations/start", {
      method: "POST",
      headers: authHeader(token),
      body: JSON.stringify({ ndrEventId }),
    }),

  // Customer session APIs (Bearer conversation token)
  getCustomerStatus: (token: string) =>
    requestJson<CustomerStatus>("/api/v1/conversations/session/status", {
      headers: authHeader(token),
    }),
  getCustomerMessages: (token: string) =>
    requestJson<{ items: CustomerMessage[] }>("/api/v1/conversations/session/messages", {
      headers: authHeader(token),
    }),
  sendCustomerMessage: (token: string, message: string, externalMsgId?: string) =>
    requestJson<{
      state: string;
      duplicate: boolean;
      pausedForHuman: boolean;
      reply: string | null;
      language: string | null;
      outcome: string | null;
    }>("/api/v1/conversations/session/messages", {
      method: "POST",
      headers: authHeader(token),
      body: JSON.stringify({ message, externalMsgId }),
    }),
  submitSecureAddress: (
    token: string,
    body: { line1: string; landmark: string; city: string; pincode: string },
  ) =>
    requestJson<{ accepted: boolean; state?: string; reason?: string; message?: string }>(
      "/api/v1/conversations/session/address",
      {
        method: "POST",
        headers: authHeader(token),
        body: JSON.stringify(body),
      },
    ),
  confirmCustomerProposal: (token: string) =>
    requestJson<{ state: string; reply: string | null; outcome: string | null }>(
      "/api/v1/conversations/session/confirm",
      {
        method: "POST",
        headers: authHeader(token),
        body: JSON.stringify({ confirmed: true }),
      },
    ),
  updateCustomerLanguage: (token: string, language: string) =>
    requestJson<{ language: string; script: string }>("/api/v1/conversations/session/language", {
      method: "PATCH",
      headers: authHeader(token),
      body: JSON.stringify({ language }),
    }),
  submitVoiceTurn: (
    token: string,
    body: { audioBase64: string; mimeType: string; filename?: string; languageHint?: string },
  ) =>
    requestJson<{
      sessionId: string;
      noSpeech: boolean;
      transcript: string;
      languageCode: string | null;
      replyText?: string | null;
      state?: string;
      outcome?: string | null;
      language?: string | null;
      pausedForHuman?: boolean;
      trackingCode?: string;
      ttsAudioBase64?: string | null;
      ttsFormat?: string | null;
      ttsSampleRate?: number | null;
      ttsUnavailableReason?: string | null;
    }>("/api/v1/conversations/session/voice-turn", {
      method: "POST",
      headers: authHeader(token),
      body: JSON.stringify(body),
    }),

  // Operations auth
  opsLogin: (body: { email: string; name?: string; role: OpsRole; passcode?: string }) =>
    requestJson<{ token: string; user: OpsUser }>("/api/v1/ops/auth/login", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // Operations APIs
  getOpsOverview: (token: string, filters?: { from?: string; to?: string; brand?: string }) =>
    requestJson<{ data: OpsOverview }>(`/api/v1/ops/overview${qs(filters ?? {})}`, {
      headers: authHeader(token),
    }),
  getAnalyticsSummary: (token: string, filters?: { from?: string; to?: string; brand?: string }) =>
    requestJson<{ data: AnalyticsSummary }>(`/api/v1/analytics/summary${qs(filters ?? {})}`, {
      headers: authHeader(token),
    }),
  listNdr: (
    token: string,
    params: {
      page?: number;
      limit?: number;
      state?: string;
      reasonCode?: string;
      brand?: string;
      search?: string;
      language?: string;
      paymentMode?: string;
      controlMode?: string;
    },
  ) =>
    requestJson<{ items: NdrListItem[]; page: number; limit: number; total: number }>(
      `/api/v1/ndr${qs(params)}`,
      { headers: authHeader(token) },
    ),
  getNdrDetail: (token: string, id: string) =>
    requestJson<{ data: Record<string, unknown> }>(`/api/v1/ndr/${id}`, {
      headers: authHeader(token),
    }),
  listConversations: (
    token: string,
    params: { page?: number; limit?: number; state?: string; controlMode?: string },
  ) =>
    requestJson<{ items: Array<Record<string, unknown>>; page: number; limit: number; total: number }>(
      `/api/v1/conversations${qs(params)}`,
      { headers: authHeader(token) },
    ),
  getConversationDetail: (token: string, id: string) =>
    requestJson<{ data: Record<string, unknown> }>(`/api/v1/conversations/${id}`, {
      headers: authHeader(token),
    }),
  getHandoverQueue: (token: string) =>
    requestJson<{
      items: Array<Record<string, unknown>>;
      activeTakeovers: number;
      unknownWrites: Array<Record<string, unknown>>;
    }>("/api/v1/ops/handover", { headers: authHeader(token) }),
  startTakeover: (token: string, conversationId: string, reason?: string) =>
    requestJson<{ data: unknown }>(`/api/v1/ops/conversations/${conversationId}/takeover`, {
      method: "POST",
      headers: authHeader(token),
      body: JSON.stringify({ reason }),
    }),
  sendOperatorMessage: (token: string, conversationId: string, message: string) =>
    requestJson<{ data: unknown }>(`/api/v1/ops/conversations/${conversationId}/messages`, {
      method: "POST",
      headers: authHeader(token),
      body: JSON.stringify({ message }),
    }),
  addTakeoverNote: (token: string, conversationId: string, note: string) =>
    requestJson<{ data: unknown }>(`/api/v1/ops/conversations/${conversationId}/notes`, {
      method: "POST",
      headers: authHeader(token),
      body: JSON.stringify({ note }),
    }),
  releaseTakeover: (
    token: string,
    conversationId: string,
    action: "RESUME_AI" | "RESOLVE" | "CLOSE",
    note?: string,
  ) =>
    requestJson<{ data: unknown }>(`/api/v1/ops/conversations/${conversationId}/release`, {
      method: "POST",
      headers: authHeader(token),
      body: JSON.stringify({ action, note }),
    }),
  listVoiceCalls: (token: string) =>
    requestJson<{ items: VoiceCallRow[] }>("/api/v1/voice/calls", { headers: authHeader(token) }),
  getVoiceCompliance: (token: string) =>
    requestJson<VoiceCompliance>("/api/v1/voice/compliance", { headers: authHeader(token) }),
  getVoiceAnalytics: (token: string) =>
    requestJson<{ data: VoiceAnalytics }>("/api/v1/voice/analytics", {
      headers: authHeader(token),
    }),
  listBrands: (token: string) =>
    requestJson<{ items: BrandConfigRow[] }>("/api/v1/ops/brands", { headers: authHeader(token) }),
  updateBrand: (token: string, id: string, patch: Partial<BrandConfigRow>) =>
    requestJson<{ data: BrandConfigRow }>(`/api/v1/ops/brands/${id}`, {
      method: "PATCH",
      headers: authHeader(token),
      body: JSON.stringify(patch),
    }),
  getTmsMetrics: (token: string) =>
    requestJson<{ data: Record<string, unknown> }>("/api/v1/ops/tms/metrics", {
      headers: authHeader(token),
    }),
  getAgentMetrics: (token: string) =>
    requestJson<{ data: Record<string, unknown> }>("/api/v1/ops/agent/metrics", {
      headers: authHeader(token),
    }),
  triggerTmsSync: (token: string, mode: "initial" | "open" | "closed") =>
    requestJson<{ queued: boolean; jobId: string }>("/api/v1/ops/tms/sync", {
      method: "POST",
      headers: authHeader(token),
      body: JSON.stringify({ mode }),
    }),
  triggerTmsReconcile: (token: string) =>
    requestJson<{ queued: number }>("/api/v1/ops/tms/reconcile", {
      method: "POST",
      headers: authHeader(token),
      body: JSON.stringify({}),
    }),
};
