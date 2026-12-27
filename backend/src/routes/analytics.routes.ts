import { Router } from "express";
import { analyticsSummaryHandler } from "../controllers/resource.controllers.js";
import { requireOpsAuth } from "../middleware/auth.js";

export const analyticsRouter = Router();
analyticsRouter.use(requireOpsAuth);
analyticsRouter.get("/summary", analyticsSummaryHandler);
