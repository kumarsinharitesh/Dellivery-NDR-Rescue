import { getEnv } from "../../config/env.js";
import { ExotelVoiceProvider } from "./exotel.provider.js";
import { MockVoiceProvider } from "./mock.provider.js";
import type { VoiceProvider } from "./provider.js";

export function getVoiceProvider(): VoiceProvider {
  const env = getEnv();
  if (env.VOICE_PROVIDER === "exotel") {
    return new ExotelVoiceProvider({
      baseUrl: env.EXOTEL_BASE_URL,
      accountSid: env.EXOTEL_ACCOUNT_SID,
      apiKey: env.EXOTEL_API_KEY,
      apiToken: env.EXOTEL_API_TOKEN,
      callerId: env.EXOTEL_CALLER_ID,
    });
  }
  return new MockVoiceProvider();
}

export { evaluateVoiceComplianceGate } from "./compliance.js";
export { ExotelVoiceProvider } from "./exotel.provider.js";
export { MockVoiceProvider } from "./mock.provider.js";
export type * from "./provider.js";
