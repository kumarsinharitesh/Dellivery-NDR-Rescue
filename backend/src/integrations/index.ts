/**
 * External integration boundaries (implemented in Phases 2–3).
 * Keeping typed interfaces here ensures controllers and services stay decoupled
 * from TMS, Sarvam 105B, and telephony provider SDK details.
 */

export interface TmsIntegrationPort {
  fetchNdrPage(cursor: string | null, limit: number): Promise<unknown>;
  validatePincode(pincode: string): Promise<{ serviceable: boolean }>;
}

export interface LlmGatewayPort {
  model: string;
}

export interface VoiceProviderPort {
  provider: string;
  enabled: boolean;
}
