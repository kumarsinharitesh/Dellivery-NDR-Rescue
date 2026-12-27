import type { Request, Response } from "express";
import { z } from "zod";
import { getPrisma } from "../config/prisma.js";
import { EvalContextService } from "../services/evalContext.service.js";
import { BadRequestError } from "../utils/errors.js";

const createEvalConversationSchema = z.object({
  awb: z.string().trim().min(3).max(64),
  tms_api_key: z.string().trim().min(8).max(256),
});

const evalConversationIdSchema = z.object({
  id: z.string().uuid(),
});

const postEvalMessageSchema = z.object({
  text: z.string().trim().min(1).max(2000),
});

export async function createEvalConversation(req: Request, res: Response): Promise<void> {
  const parsed = createEvalConversationSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new BadRequestError("Invalid evaluation conversation request", parsed.error.flatten().fieldErrors);
  }

  const service = new EvalContextService(getPrisma());
  const result = await service.startEvalConversation({
    awb: parsed.data.awb,
    tmsApiKey: parsed.data.tms_api_key,
    correlationId: req.correlationId,
  });

  res.status(201).json({
    conversation_id: result.conversationId,
    messages: result.messages,
  });
}

export async function postEvalMessage(req: Request, res: Response): Promise<void> {
  const paramsParsed = evalConversationIdSchema.safeParse(req.params);
  if (!paramsParsed.success) {
    throw new BadRequestError("Invalid evaluation conversation ID");
  }
  const bodyParsed = postEvalMessageSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    throw new BadRequestError("Invalid evaluation message payload", bodyParsed.error.flatten().fieldErrors);
  }

  const service = new EvalContextService(getPrisma());
  const result = await service.sendEvalMessage({
    conversationId: paramsParsed.data.id,
    text: bodyParsed.data.text,
    correlationId: req.correlationId,
  });

  res.status(200).json({
    messages: result.messages,
  });
}
