import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { getEnv } from "../config/env.js";
import { runScheduledMaintenanceTick } from "../services/backgroundJobDrain.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { AppError, UnauthorizedError } from "../utils/errors.js";

export const internalRouter = Router();

function verifyCronSecret(req: Request): void {
  const secret = getEnv().CRON_SECRET;
  if (!secret) {
    throw new AppError(
      503,
      "CRON_NOT_CONFIGURED",
      "CRON_SECRET must be configured to invoke scheduled serverless worker ticks.",
    );
  }

  const authHeader = req.header("authorization") ?? "";
  const [scheme, token] = authHeader.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    throw new UnauthorizedError("Missing Bearer CRON_SECRET token");
  }

  const expectedBuf = Buffer.from(secret, "utf8");
  const providedBuf = Buffer.from(token, "utf8");
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    throw new UnauthorizedError("Invalid CRON_SECRET token");
  }
}

const cronWorkerHandler = asyncHandler(async (req: Request, res: Response) => {
  verifyCronSecret(req);
  const result = await runScheduledMaintenanceTick({
    maxJobs: 10,
    maxDurationMs: 35_000,
  });
  res.status(200).json({ ok: true, ...result });
});

// Vercel Cron issues GET; allow POST for manual authenticated ops/scheduler triggers
internalRouter.get("/cron/worker", cronWorkerHandler);
internalRouter.post("/cron/worker", cronWorkerHandler);
