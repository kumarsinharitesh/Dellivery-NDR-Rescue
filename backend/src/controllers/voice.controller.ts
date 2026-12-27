import crypto from "node:crypto";
import type { Request, Response } from "express";
import { z } from "zod";
import { getEnv } from "../config/env.js";
import { getPrisma } from "../config/prisma.js";
import { evaluateVoiceComplianceGate, getVoiceProvider } from "../integrations/voice/index.js";
import {
  VoiceCallService,
  getVoiceAnalyticsSummary,
} from "../services/voiceCall.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { UnauthorizedError } from "../utils/errors.js";

const triggerVoiceBodySchema = z.object({
  conversationId: z.string().uuid("conversationId must be a valid UUID"),
});

function verifyOptionalCallbackToken(req: Request): void {
  const secret = getEnv().VOICE_CALLBACK_TOKEN_SECRET;
  if (!secret) return;
  const provided = String(req.query.token ?? req.header("x-voice-callback-token") ?? "");
  if (!provided) throw new UnauthorizedError("Missing voice callback token");
  const exp = Buffer.from(secret, "utf8");
  const got = Buffer.from(provided, "utf8");
  if (exp.length !== got.length || !crypto.timingSafeEqual(exp, got)) {
    throw new UnauthorizedError("Invalid voice callback token");
  }
}

export const triggerVoiceCallHandler = asyncHandler(async (req: Request, res: Response) => {
  const { conversationId } = triggerVoiceBodySchema.parse(req.body);
  const service = new VoiceCallService(getPrisma(), getVoiceProvider());
  const result = await service.dispatchVoiceReminder({
    conversationId,
    correlationId: req.correlationId,
  });

  res.status(result.dispatched ? 202 : 409).json(result);
});

export const exotelWebhookHandler = asyncHandler(async (req: Request, res: Response) => {
  verifyOptionalCallbackToken(req);
  const payload = (req.body && typeof req.body === "object" ? req.body : {}) as Record<
    string,
    unknown
  >;
  const service = new VoiceCallService(getPrisma(), getVoiceProvider());
  const result = await service.processStatusWebhook(payload);

  res.status(200).json({
    accepted: true,
    duplicate: result.duplicate,
    eventKey: result.eventKey,
  });
});

export const voiceComplianceStatusHandler = asyncHandler(async (_req: Request, res: Response) => {
  const env = getEnv();
  const provider = getVoiceProvider();
  res.json({
    provider: provider.name,
    providerConfig: provider.validateProviderConfiguration(),
    compliance: evaluateVoiceComplianceGate({ env }),
    recordingEnabled: env.VOICE_RECORDING_ENABLED,
    sttModel: env.SARVAM_STT_MODEL,
    ttsModel: env.SARVAM_TTS_MODEL,
  });
});

export const voiceAnalyticsHandler = asyncHandler(async (_req: Request, res: Response) => {
  const data = await getVoiceAnalyticsSummary(getPrisma());
  res.json({ data });
});
