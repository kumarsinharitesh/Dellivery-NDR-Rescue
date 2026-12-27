import type { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import {
  createConversationOrchestrator,
  getSarvamObservabilityMetrics,
} from "../agents/index.js";
import { getQuickReplyDatesIst } from "../validators/reattempt.validator.js";
import { getEnv } from "../config/env.js";
import { getPrisma } from "../config/prisma.js";
import {
  createDemoConversationSession,
  type DemoLanguage,
  type DemoReasonCode,
} from "../services/demoConversation.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { BadRequestError, NotFoundError, UnauthorizedError } from "../utils/errors.js";
import {
  deriveTrackingCode,
  hashTrackingCode,
  normalizeTrackingCode,
} from "../utils/trackingCode.js";

export const startConversationBodySchema = z.object({
  ndrEventId: z.string().uuid("ndrEventId must be a valid UUID"),
});

export const customerMessageBodySchema = z.object({
  message: z.string().trim().min(1, "Message is required").max(1000),
  externalMsgId: z.string().min(1).max(120).optional(),
});

export const secureAddressFormBodySchema = z.object({
  line1: z.string().trim().min(5, "House/building address is required").max(250),
  landmark: z.string().trim().min(2, "Landmark is required").max(120),
  city: z.string().trim().min(2, "City is required").max(80),
  pincode: z.string().regex(/^[1-9]\d{5}$/, "Pincode must be a valid 6-digit Indian pincode"),
});

export const confirmProposalBodySchema = z.object({
  confirmed: z.literal(true, {
    errorMap: () => ({ message: "Explicit confirmation (confirmed: true) is required." }),
  }),
});

export function signCustomerChatToken(conversationId: string): string {
  return jwt.sign(
    { conversationId, scope: "customer_chat" },
    getEnv().CUSTOMER_TOKEN_SECRET,
    { expiresIn: "7d" },
  );
}

export const startConversationHandler = asyncHandler(async (req: Request, res: Response) => {
  const { ndrEventId } = startConversationBodySchema.parse(req.body);
  const orchestrator = createConversationOrchestrator();
  const started = await orchestrator.startConversationForNdr(ndrEventId);

  // Signed customer-scoped JWT bound to this conversationId
  const sessionJwt = signCustomerChatToken(started.conversationId);

  res.status(started.created ? 201 : 200).json({
    conversationId: started.conversationId,
    trackingCode: deriveTrackingCode(started.conversationId, getEnv().CUSTOMER_TOKEN_SECRET),
    state: started.state,
    created: started.created,
    customerToken: sessionJwt,
  });
});

function requireCustomerConversationId(req: Request): string {
  const id = req.customerActor?.conversationId;
  if (!id) throw new UnauthorizedError("Customer conversation context missing");
  return id;
}

export const postCustomerMessageHandler = asyncHandler(async (req: Request, res: Response) => {
  const conversationId = requireCustomerConversationId(req);
  const body = customerMessageBodySchema.parse(req.body);
  const orchestrator = createConversationOrchestrator();

  const result = await orchestrator.handleCustomerMessage({
    conversationId,
    messageText: body.message,
    externalMsgId: body.externalMsgId,
    correlationId: req.correlationId,
  });

  res.status(result.duplicate ? 200 : 201).json({
    state: result.state,
    duplicate: result.duplicate,
    pausedForHuman: result.pausedForHuman,
    reply: result.replyText,
    language: result.language,
    outcome: result.outcome,
  });
});

export const getCustomerMessagesHandler = asyncHandler(async (req: Request, res: Response) => {
  const conversationId = requireCustomerConversationId(req);
  const prisma = getPrisma();
  const messages = await prisma.message.findMany({
    where: { conversationId },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      direction: true,
      senderType: true,
      bodyRedacted: true,
      language: true,
      createdAt: true,
    },
  });
  res.json({ items: messages });
});

export const getCustomerStatusHandler = asyncHandler(async (req: Request, res: Response) => {
  const conversationId = requireCustomerConversationId(req);
  const prisma = getPrisma();
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: {
      state: true,
      detectedLanguage: true,
      script: true,
      controlMode: true,
      proposedActionJson: true,
      outcome: {
        select: {
          action: true,
          confirmedByCustomer: true,
          tmsSynced: true,
        },
      },
      ndrEvent: {
        select: {
          reasonCode: true,
          shipment: {
            select: {
              brand: true,
              codAmountInr: true,
              addressCity: true,
              deliveryStatus: true,
            },
          },
        },
      },
    },
  });
  if (!conv) throw new NotFoundError("Conversation not found");

  const env = getEnv();
  const trackingCode = deriveTrackingCode(conversationId, env.CUSTOMER_TOKEN_SECRET);
  res.json({
    trackingCode,
    state: conv.state,
    language: conv.detectedLanguage,
    script: conv.script,
    humanAssisted: conv.controlMode === "HUMAN",
    localDemoNoTms: env.NODE_ENV !== "production" && !env.TMS_API_KEY,
    proposedAction: conv.proposedActionJson,
    outcome: conv.outcome,
    availableDatesIst: getQuickReplyDatesIst(),
    allowedSlots: ["morning", "afternoon", "evening"],
    order: {
      brand: conv.ndrEvent.shipment.brand,
      codAmountInr: conv.ndrEvent.shipment.codAmountInr,
      city: conv.ndrEvent.shipment.addressCity,
      deliveryStatus: conv.ndrEvent.shipment.deliveryStatus,
      reasonCode: conv.ndrEvent.reasonCode,
    },
  });
});

const updateLangSchema = z.object({
  language: z.enum(["english", "hinglish", "hindi", "tamil"]),
});

export const updateCustomerLanguageHandler = asyncHandler(async (req: Request, res: Response) => {
  const conversationId = requireCustomerConversationId(req);
  const { language } = updateLangSchema.parse(req.body);
  const script =
    language === "hindi" ? "devanagari" : language === "tamil" ? "tamil" : "latin";
  await getPrisma().conversation.update({
    where: { id: conversationId },
    data: { detectedLanguage: language, script },
  });
  res.json({ language, script });
});

export const submitSecureAddressHandler = asyncHandler(async (req: Request, res: Response) => {
  const conversationId = requireCustomerConversationId(req);
  const body = secureAddressFormBodySchema.parse(req.body);
  const orchestrator = createConversationOrchestrator();

  const result = await orchestrator.submitSecureAddressForm({
    conversationId,
    line1: body.line1,
    landmark: body.landmark,
    city: body.city,
    pincode: body.pincode,
    correlationId: req.correlationId,
  });

  res.status(result.accepted ? 200 : 422).json(result);
});

export const confirmProposalHandler = asyncHandler(async (req: Request, res: Response) => {
  const conversationId = requireCustomerConversationId(req);
  confirmProposalBodySchema.parse(req.body);
  const orchestrator = createConversationOrchestrator();

  const result = await orchestrator.confirmAndExecuteProposal({
    conversationId,
    correlationId: req.correlationId,
  });

  res.json({
    state: result.state,
    reply: result.replyText,
    outcome: result.outcome,
    language: result.language,
  });
});

const demoConversationBodySchema = z.object({
  reasonCode: z
    .enum([
      "CUSTOMER_NOT_REACHABLE",
      "ADDRESS_ISSUE",
      "FUTURE_DELIVERY_REQUESTED",
      "CUSTOMER_REFUSED",
      "COD_NOT_READY",
    ])
    .default("CUSTOMER_NOT_REACHABLE"),
  language: z.enum(["en", "hi", "ta", "hinglish"]).default("en"),
});

/**
 * Development-only one-click demo launcher (strictly 404 in NODE_ENV=production).
 * Creates a synthetic NDR + real signed customer JWT with zero auth bypass.
 */
export const createDemoConversationHandler = asyncHandler(async (req: Request, res: Response) => {
  if (getEnv().NODE_ENV === "production") {
    throw new NotFoundError("Endpoint not available");
  }
  const body = demoConversationBodySchema.parse(req.body ?? {});
  const result = await createDemoConversationSession({
    reasonCode: body.reasonCode as DemoReasonCode,
    language: body.language as DemoLanguage,
    allowLocalSynthetic: true,
  });
  res.status(201).json(result);
});

const lookupTokenBodySchema = z.object({
  trackingCode: z.string().trim().min(6).max(32),
});

/**
 * Lets customers return to their order chat from the homepage by entering their
 * short human-friendly token number (e.g. `DLV-7K4M-9P2X`).
 * Rate-limited and backed by HMAC-SHA256 hashed lookup — never bypasses JWT auth.
 */
export const lookupConversationByTokenHandler = asyncHandler(async (req: Request, res: Response) => {
  const { trackingCode: rawInput } = lookupTokenBodySchema.parse(req.body);
  const normalized = normalizeTrackingCode(rawInput);
  if (!normalized) {
    throw new BadRequestError("Please enter a valid token number (e.g. DLV-7K4M-9P2X).");
  }

  const env = getEnv();
  const tokenHash = hashTrackingCode(normalized, env.CUSTOMER_TOKEN_SECRET);
  const conv = await getPrisma().conversation.findUnique({
    where: { tokenHash },
    select: { id: true, state: true },
  });
  if (!conv) {
    throw new NotFoundError(
      "No order chat found for that token number. Please double-check and try again.",
    );
  }

  const customerToken = signCustomerChatToken(conv.id);
  res.json({
    trackingCode: normalized,
    state: conv.state,
    customerToken,
  });
});

export const agentMetricsHandler = asyncHandler(async (_req: Request, res: Response) => {
  const data = await getSarvamObservabilityMetrics(getPrisma());
  res.json({ data });
});
