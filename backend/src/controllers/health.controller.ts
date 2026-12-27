import type { Request, Response } from "express";
import { getHealthReport } from "../services/health.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const getHealth = asyncHandler(async (_req: Request, res: Response) => {
  const report = await getHealthReport();
  res.status(report.database.connected ? 200 : 503).json(report);
});
