import { Router } from "express";
import {
  confirmProposalHandler,
  createDemoConversationHandler,
  getCustomerMessagesHandler,
  getCustomerStatusHandler,
  lookupConversationByTokenHandler,
  postCustomerMessageHandler,
  startConversationHandler,
  submitSecureAddressHandler,
  updateCustomerLanguageHandler,
} from "../controllers/conversationAgent.controller.js";
import { postBrowserVoiceTurnHandler } from "../controllers/browserVoiceHttp.controller.js";
import {
  conversationsGetHandler,
  conversationsListHandler,
  customerConversationGetHandler,
} from "../controllers/resource.controllers.js";
import { requireCustomerToken, requireOpsAuth } from "../middleware/auth.js";
import { trackingLookupRateLimiter } from "../middleware/rateLimit.js";
import { validateRequest } from "../middleware/validate.js";
import { conversationListQuerySchema, uuidParamSchema } from "../validators/common.validators.js";

export const conversationsRouter = Router();

// Privacy headers on all customer-facing session endpoints
conversationsRouter.use("/session", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

// Customer-facing session endpoints (scoped by customer conversation token)
conversationsRouter.get("/session/me", requireCustomerToken, customerConversationGetHandler);
conversationsRouter.get("/session/status", requireCustomerToken, getCustomerStatusHandler);
conversationsRouter.get("/session/messages", requireCustomerToken, getCustomerMessagesHandler);
conversationsRouter.post("/session/messages", requireCustomerToken, postCustomerMessageHandler);
conversationsRouter.post("/session/voice-turn", requireCustomerToken, postBrowserVoiceTurnHandler);
conversationsRouter.post("/session/address", requireCustomerToken, submitSecureAddressHandler);
conversationsRouter.post("/session/confirm", requireCustomerToken, confirmProposalHandler);
conversationsRouter.patch("/session/language", requireCustomerToken, updateCustomerLanguageHandler);

// Customer token-number lookup (rate-limited; returns signed customer JWT on match)
conversationsRouter.post("/lookup", trackingLookupRateLimiter, lookupConversationByTokenHandler);

// Development-only one-click demo session launcher (returns 404 in production)
conversationsRouter.post("/demo", createDemoConversationHandler);

// Operations-facing endpoints
conversationsRouter.post("/start", requireOpsAuth, startConversationHandler);
conversationsRouter.get(
  "/",
  requireOpsAuth,
  validateRequest({ query: conversationListQuerySchema }),
  conversationsListHandler,
);
conversationsRouter.get(
  "/:id",
  requireOpsAuth,
  validateRequest({ params: uuidParamSchema }),
  conversationsGetHandler,
);
