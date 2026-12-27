import { createApp } from "./app.js";
import { getEnv } from "./config/env.js";
import { disconnectPrisma } from "./config/prisma.js";
import { sseHub } from "./events/sseHub.js";
import { attachBrowserVoiceGateway } from "./integrations/voice/browserVoice.gateway.js";
import { logger } from "./utils/logger.js";

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const app = createApp();

  const server = app.listen(env.PORT, "0.0.0.0", () => {
    logger.info("Backend server started", {
      host: "0.0.0.0",
      port: env.PORT,
      environment: env.NODE_ENV,
      tmsBaseUrl: env.TMS_BASE_URL,
      voiceFallbackEnabled: env.VOICE_FALLBACK_ENABLED,
      evalEndpointsEnabled: env.ENABLE_EVAL_ENDPOINTS,
    });
  });

  // Customer-initiated in-browser voice chat (strictly separate from Exotel outbound calling)
  const browserVoiceWss = attachBrowserVoiceGateway(server);

  const shutdown = async (signal: string) => {
    logger.info("Shutdown signal received", { signal });
    sseHub.closeAll();
    browserVoiceWss.close();
    const forceTimer = setTimeout(() => process.exit(1), 10_000);
    forceTimer.unref();
    server.close(async () => {
      await disconnectPrisma();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

bootstrap().catch((err) => {
  logger.error("Failed to start backend server", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
