import { getEnv } from "../../config/env.js";
import { SarvamClient } from "./client.js";

let cachedSarvamClient: SarvamClient | null = null;

export function getSarvamClient(): SarvamClient {
  if (!cachedSarvamClient) {
    const env = getEnv();
    cachedSarvamClient = new SarvamClient({
      baseUrl: env.SARVAM_BASE_URL,
      apiKey: env.SARVAM_API_KEY,
      model: env.SARVAM_MODEL,
      timeoutMs: env.SARVAM_TIMEOUT_MS,
      maxRetries: env.SARVAM_MAX_RETRIES,
    });
  }
  return cachedSarvamClient;
}
