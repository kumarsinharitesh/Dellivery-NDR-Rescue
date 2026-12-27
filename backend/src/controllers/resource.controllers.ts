import type { Request, Response } from "express";
import type { ControlMode, ConversationState, DeliveryStatus, NdrReasonCode, NdrState } from "@prisma/client";
import { sseHub } from "../events/sseHub.js";
import { getConversationSafeView, listConversations } from "../services/conversation.service.js";
import { getNdrEventById, listNdrEvents } from "../services/ndr.service.js";
import { getAnalyticsSummary, getOpsOverview, listVoiceCalls } from "../services/ops.service.js";
import { getShipmentById, listShipments } from "../services/shipment.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { AppError } from "../utils/errors.js";

export const shipmentsListHandler = asyncHandler(async (req: Request, res: Response) => {
  const data = await listShipments({
    page: Number(req.query.page ?? 1),
    limit: Number(req.query.limit ?? 25),
    brand: typeof req.query.brand === "string" ? req.query.brand : undefined,
    deliveryStatus:
      typeof req.query.deliveryStatus === "string"
        ? (req.query.deliveryStatus as DeliveryStatus)
        : undefined,
  });
  res.json(data);
});

export const shipmentsGetHandler = asyncHandler(async (req: Request, res: Response) => {
  const shipment = await getShipmentById(String(req.params.id));
  res.json({ data: shipment });
});

export const ndrListHandler = asyncHandler(async (req: Request, res: Response) => {
  const from = typeof req.query.from === "string" ? new Date(req.query.from) : undefined;
  const to = typeof req.query.to === "string" ? new Date(req.query.to) : undefined;
  const data = await listNdrEvents({
    page: Number(req.query.page ?? 1),
    limit: Number(req.query.limit ?? 25),
    state: typeof req.query.state === "string" ? (req.query.state as NdrState) : undefined,
    reasonCode:
      typeof req.query.reasonCode === "string" ? (req.query.reasonCode as NdrReasonCode) : undefined,
    brand: typeof req.query.brand === "string" ? req.query.brand : undefined,
    search: typeof req.query.search === "string" ? req.query.search : undefined,
    language: typeof req.query.language === "string" ? req.query.language : undefined,
    paymentMode:
      typeof req.query.paymentMode === "string"
        ? (req.query.paymentMode as "COD" | "PREPAID")
        : undefined,
    controlMode:
      typeof req.query.controlMode === "string"
        ? (req.query.controlMode as ControlMode)
        : undefined,
    from: from && !Number.isNaN(from.getTime()) ? from : undefined,
    to: to && !Number.isNaN(to.getTime()) ? to : undefined,
  });
  res.json(data);
});

export const ndrGetHandler = asyncHandler(async (req: Request, res: Response) => {
  const ndr = await getNdrEventById(String(req.params.id));
  res.json({ data: ndr });
});

export const conversationsListHandler = asyncHandler(async (req: Request, res: Response) => {
  const data = await listConversations({
    page: Number(req.query.page ?? 1),
    limit: Number(req.query.limit ?? 25),
    state: typeof req.query.state === "string" ? (req.query.state as ConversationState) : undefined,
    controlMode:
      typeof req.query.controlMode === "string" ? (req.query.controlMode as ControlMode) : undefined,
  });
  res.json(data);
});

export const conversationsGetHandler = asyncHandler(async (req: Request, res: Response) => {
  const conversation = await getConversationSafeView(String(req.params.id));
  res.json({ data: conversation });
});

export const customerConversationGetHandler = asyncHandler(async (req: Request, res: Response) => {
  const conversationId = req.customerActor?.conversationId;
  if (!conversationId) {
    throw new AppError(401, "UNAUTHORIZED", "Customer conversation context missing");
  }
  const conversation = await getConversationSafeView(conversationId);
  res.json({ data: conversation });
});

export const customerMessageNotImplemented = asyncHandler(async (_req: Request, _res: Response) => {
  throw new AppError(
    501,
    "NOT_IMPLEMENTED",
    "AI conversation turn engine will be enabled in Phase 3.",
  );
});

export const opsOverviewHandler = asyncHandler(async (req: Request, res: Response) => {
  const from = typeof req.query.from === "string" ? new Date(req.query.from) : undefined;
  const to = typeof req.query.to === "string" ? new Date(req.query.to) : undefined;
  const brand = typeof req.query.brand === "string" && req.query.brand ? req.query.brand : undefined;
  const data = await getOpsOverview({
    from: from && !Number.isNaN(from.getTime()) ? from : undefined,
    to: to && !Number.isNaN(to.getTime()) ? to : undefined,
    brand,
  });
  res.json({ data });
});

export const opsStreamHandler = (req: Request, res: Response): void => {
  sseHub.subscribe("ops", res);
  void req;
};

export const opsTakeoverNotImplemented = asyncHandler(async (_req: Request, _res: Response) => {
  throw new AppError(
    501,
    "NOT_IMPLEMENTED",
    "Human takeover workflow will be enabled in Phase 4.",
  );
});

export const analyticsSummaryHandler = asyncHandler(async (req: Request, res: Response) => {
  const from = typeof req.query.from === "string" ? new Date(req.query.from) : undefined;
  const to = typeof req.query.to === "string" ? new Date(req.query.to) : undefined;
  const brand = typeof req.query.brand === "string" && req.query.brand ? req.query.brand : undefined;
  const data = await getAnalyticsSummary({
    from: from && !Number.isNaN(from.getTime()) ? from : undefined,
    to: to && !Number.isNaN(to.getTime()) ? to : undefined,
    brand,
  });
  res.json({ data });
});

export const voiceListHandler = asyncHandler(async (_req: Request, res: Response) => {
  const items = await listVoiceCalls();
  res.json({ items });
});

export const voiceTriggerNotImplemented = asyncHandler(async (_req: Request, _res: Response) => {
  throw new AppError(
    501,
    "NOT_IMPLEMENTED",
    "Voice fallback dispatch will be enabled in Phase 4.",
  );
});

export const tmsWebhookNotImplemented = asyncHandler(async (_req: Request, _res: Response) => {
  throw new AppError(
    501,
    "NOT_IMPLEMENTED",
    "TMS webhook ingestion processor will be enabled in Phase 2.",
  );
});
