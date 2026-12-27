import type { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { getEnv } from "../config/env.js";
import { getPrisma } from "../config/prisma.js";
import { HumanTakeoverService } from "../services/humanTakeover.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ForbiddenError, NotFoundError, UnauthorizedError } from "../utils/errors.js";

const loginSchema = z.object({
  email: z.string().email(),
  name: z.string().trim().min(2).max(80).optional(),
  role: z.enum(["ops_agent", "ops_lead", "admin"]).default("ops_agent"),
  passcode: z.string().min(1).optional(),
});

const takeoverSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

const manualMsgSchema = z.object({
  message: z.string().trim().min(1).max(1000),
});

const noteSchema = z.object({
  note: z.string().trim().min(1).max(500),
});

const releaseSchema = z.object({
  action: z.enum(["RESUME_AI", "RESOLVE", "CLOSE"]),
  note: z.string().trim().max(500).optional(),
});

const brandUpdateSchema = z.object({
  displayName: z.string().trim().min(2).max(120).optional(),
  brandTone: z.string().trim().min(2).max(80).optional(),
  preferredLanguage: z.enum(["english", "hinglish", "hindi", "tamil"]).nullable().optional(),
  supportedLanguages: z.array(z.enum(["english", "hinglish", "hindi", "tamil"])).min(1).optional(),
  greetingStyle: z.string().trim().max(200).nullable().optional(),
  conversationStyle: z.string().trim().max(200).nullable().optional(),
  reminderDelayMinutes: z.number().int().min(5).max(1440).nullable().optional(),
  allowPrepaidSwitch: z.boolean().optional(),
  allowAddressUpdate: z.boolean().optional(),
  reminderChannel: z.enum(["CHAT", "VOICE"]).optional(),
  voiceFallbackEnabled: z.boolean().optional(),
  voiceAllowedStart: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  voiceAllowedEnd: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
  voiceSpeakerEnglish: z.string().trim().max(80).nullable().optional(),
  voiceSpeakerHindi: z.string().trim().max(80).nullable().optional(),
  voiceSpeakerTamil: z.string().trim().max(80).nullable().optional(),
});

/**
 * Issues a signed operations JWT.
 * In production requires OPS_LOGIN_PASSCODE env var; in dev/test allows local role sign-in.
 */
export const opsLoginHandler = asyncHandler(async (req: Request, res: Response) => {
  const env = getEnv();
  const body = loginSchema.parse(req.body);
  const configuredPasscode = process.env.OPS_LOGIN_PASSCODE;

  if (env.NODE_ENV === "production") {
    if (!configuredPasscode || body.passcode !== configuredPasscode) {
      throw new UnauthorizedError("Invalid operations credentials");
    }
  } else if (configuredPasscode && body.passcode !== configuredPasscode) {
    throw new UnauthorizedError("Invalid operations passcode");
  }

  const displayName = body.name ?? body.email.split("@")[0] ?? "Ops User";
  const token = jwt.sign(
    { sub: body.email.toLowerCase(), name: displayName, role: body.role },
    env.JWT_SECRET,
    { expiresIn: "12h" },
  );

  res.json({
    token,
    user: { id: body.email.toLowerCase(), name: displayName, role: body.role },
  });
});

export const opsMeHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.opsActor) throw new UnauthorizedError();
  res.json({ user: req.opsActor });
});

export const handoverListHandler = asyncHandler(async (_req: Request, res: Response) => {
  const service = new HumanTakeoverService(getPrisma());
  res.json(await service.listHandoverQueue());
});

export const takeoverStartHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.opsActor) throw new UnauthorizedError();
  const { reason } = takeoverSchema.parse(req.body ?? {});
  const service = new HumanTakeoverService(getPrisma());
  const data = await service.takeOver(String(req.params.id), req.opsActor, reason);
  res.status(200).json({ data });
});

export const takeoverMessageHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.opsActor) throw new UnauthorizedError();
  const { message } = manualMsgSchema.parse(req.body);
  const service = new HumanTakeoverService(getPrisma());
  const data = await service.sendManualMessage(String(req.params.id), req.opsActor, message);
  res.status(201).json({ data });
});

export const takeoverNoteHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.opsActor) throw new UnauthorizedError();
  const { note } = noteSchema.parse(req.body);
  const service = new HumanTakeoverService(getPrisma());
  const data = await service.addInternalNote(String(req.params.id), req.opsActor, note);
  res.json({ data });
});

export const takeoverReleaseHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.opsActor) throw new UnauthorizedError();
  const body = releaseSchema.parse(req.body);
  const service = new HumanTakeoverService(getPrisma());
  const data = await service.completeTakeover(
    String(req.params.id),
    req.opsActor,
    body.action,
    body.note,
  );
  res.json({ data });
});

export const listBrandsHandler = asyncHandler(async (_req: Request, res: Response) => {
  const items = await getPrisma().brandConfig.findMany({
    orderBy: { displayName: "asc" },
  });
  res.json({ items });
});

export const updateBrandHandler = asyncHandler(async (req: Request, res: Response) => {
  if (!req.opsActor || !["admin", "ops_lead"].includes(req.opsActor.role)) {
    throw new ForbiddenError("Only ops_lead or admin can update brand configurations");
  }
  const id = String(req.params.id);
  const data = brandUpdateSchema.parse(req.body);
  const prisma = getPrisma();
  const existing = await prisma.brandConfig.findUnique({ where: { id } });
  if (!existing) throw new NotFoundError("Brand configuration not found");

  // Global safety override: brand config can NEVER enable voice recording here
  const updated = await prisma.brandConfig.update({
    where: { id },
    data: {
      ...data,
      voiceRecordingEnabled: false,
    },
  });
  res.json({ data: updated });
});
