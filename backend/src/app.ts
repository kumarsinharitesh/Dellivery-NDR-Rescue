import cors from "cors";
import express, { type Request, type Response } from "express";
import helmet from "helmet";
import { getEnv } from "./config/env.js";
import { correlationIdMiddleware } from "./middleware/correlationId.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { piiRedactionMiddleware } from "./middleware/piiRedaction.js";
import { apiRateLimiter } from "./middleware/rateLimit.js";
import { requestLoggerMiddleware } from "./middleware/requestLogger.js";
import { evalRouter } from "./routes/eval.routes.js";
import { healthRouter } from "./routes/health.routes.js";
import { apiV1Router } from "./routes/index.js";

export function createApp() {
  const env = getEnv();
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(",").map((origin) => origin.trim()),
      credentials: true,
    }),
  );
  app.use(correlationIdMiddleware);
  // Allow compressed/short WAV voice clips on serverless HTTP voice-turn (below Vercel 4.5MB cap)
  app.use("/api/v1/conversations/session/voice-turn", express.json({ limit: "4mb" }));
  app.use(express.json({ limit: "1mb" }));
  app.use(piiRedactionMiddleware);
  app.use(requestLoggerMiddleware);

  // Public health endpoint (exempt from auth, safe to poll by orchestrators)
  app.use("/health", healthRouter);

  // Rate-limited versioned API
  app.use("/api/v1", apiRateLimiter, apiV1Router);

  // Hidden evaluation endpoints: strictly disabled (404) unless ENABLE_EVAL_ENDPOINTS=true
  if (env.ENABLE_EVAL_ENDPOINTS) {
    app.use("/api/eval", apiRateLimiter, evalRouter);
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

let lazyDefaultApp: ReturnType<typeof createApp> | null = null;

function sanitizeInitError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/postgres(ql)?:\/\/[^\s"']+/gi, "postgresql://[REDACTED]")
    .replace(/[A-Za-z0-9+/=_-]{36,}/g, "[REDACTED]")
    .slice(0, 400);
}

/**
 * Lazy default request handler export required by Vercel's Express runtime
 * (`/var/task/backend/app.js`). Named `createApp()` stays side-effect-free
 * for tests and persistent Node servers.
 */
export default function handler(req: Request, res: Response): void {
  try {
    if (!lazyDefaultApp) {
      lazyDefaultApp = createApp();
    }
    lazyDefaultApp(req, res);
  } catch (err) {
    const message = sanitizeInitError(err);
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "error",
        service: "dellivery-backend",
        message: "Serverless backend failed to initialize",
        error: message,
      }),
    );
    if (!res.headersSent) {
      res.statusCode = 503;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      res.end(
        JSON.stringify({
          error: {
            code: "BACKEND_INIT_FAILED",
            message,
          },
        }),
      );
    }
  }
}
