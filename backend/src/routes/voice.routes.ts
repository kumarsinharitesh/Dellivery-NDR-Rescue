import { Router } from "express";
import { voiceListHandler } from "../controllers/resource.controllers.js";
import {
  exotelWebhookHandler,
  triggerVoiceCallHandler,
  voiceAnalyticsHandler,
  voiceComplianceStatusHandler,
} from "../controllers/voice.controller.js";
import { requireOpsAuth, requireOpsRole } from "../middleware/auth.js";
import { webhookRateLimiter } from "../middleware/rateLimit.js";

export const voiceRouter = Router();

// Provider status callbacks (protected by rate limiter + optional callback token)
voiceRouter.post("/webhooks/exotel", webhookRateLimiter, exotelWebhookHandler);

// Ops-authenticated voice endpoints
voiceRouter.use(requireOpsAuth);
voiceRouter.get("/calls", voiceListHandler);
voiceRouter.get("/compliance", voiceComplianceStatusHandler);
voiceRouter.get("/analytics", voiceAnalyticsHandler);
voiceRouter.post("/calls", requireOpsRole("ops_lead", "admin"), triggerVoiceCallHandler);
