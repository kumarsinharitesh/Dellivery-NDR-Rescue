import { Router } from "express";
import { tmsWebhookNotImplemented } from "../controllers/resource.controllers.js";
import { receiveTmsWebhookHandler } from "../controllers/tms.controller.js";
import { webhookRateLimiter } from "../middleware/rateLimit.js";
import { validateRequest } from "../middleware/validate.js";
import { tmsWebhookBodySchema } from "../validators/common.validators.js";

export const webhooksRouter = Router();

// Preserved Phase 1 route contract (must register before wildcard `:token`)
webhooksRouter.post(
  "/tms/ndr",
  webhookRateLimiter,
  validateRequest({ body: tmsWebhookBodySchema }),
  tmsWebhookNotImplemented,
);

// Phase 2 live durable `ndr.created` webhook receivers (with optional unguessable URL token)
webhooksRouter.post("/tms", webhookRateLimiter, receiveTmsWebhookHandler);
webhooksRouter.post("/tms/:token", webhookRateLimiter, receiveTmsWebhookHandler);
