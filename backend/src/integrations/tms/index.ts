import { getEnv } from "../../config/env.js";
import { getPrisma } from "../../config/prisma.js";
import { TmsClient } from "./client.js";
import { PostgresTmsRateLimiter } from "./rateLimiter.js";

let cachedLimiter: PostgresTmsRateLimiter | null = null;
let cachedClient: TmsClient | null = null;

export function getTmsRateLimiter(): PostgresTmsRateLimiter {
  if (!cachedLimiter) {
    const env = getEnv();
    cachedLimiter = new PostgresTmsRateLimiter(
      getPrisma(),
      env.TMS_API_KEY || "unconfigured",
      env.TMS_RATE_LIMIT_PER_MIN,
    );
  }
  return cachedLimiter;
}

export function getTmsClient(): TmsClient {
  if (!cachedClient) {
    const env = getEnv();
    cachedClient = new TmsClient({
      baseUrl: env.TMS_BASE_URL,
      apiKey: env.TMS_API_KEY,
      timeoutMs: env.TMS_REQUEST_TIMEOUT_MS,
      maxRetries: env.TMS_MAX_RETRIES,
      rateLimiter: getTmsRateLimiter(),
    });
  }
  return cachedClient;
}
