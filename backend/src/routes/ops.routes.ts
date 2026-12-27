import { Router } from "express";
import {
  opsOverviewHandler,
  opsStreamHandler,
} from "../controllers/resource.controllers.js";
import { agentMetricsHandler } from "../controllers/conversationAgent.controller.js";
import {
  handoverListHandler,
  listBrandsHandler,
  opsLoginHandler,
  opsMeHandler,
  takeoverMessageHandler,
  takeoverNoteHandler,
  takeoverReleaseHandler,
  takeoverStartHandler,
  updateBrandHandler,
} from "../controllers/opsConsole.controller.js";
import {
  enqueueTmsReconcileHandler,
  enqueueTmsSyncHandler,
  tmsMetricsHandler,
  tmsPincodeCheckHandler,
  tmsWritesListHandler,
} from "../controllers/tms.controller.js";
import { requireOpsAuth, requireOpsRole } from "../middleware/auth.js";

export const opsRouter = Router();

// Public ops login endpoint (issues signed JWT; requires OPS_LOGIN_PASSCODE in production)
opsRouter.post("/auth/login", opsLoginHandler);

// Authenticated ops routes
opsRouter.use(requireOpsAuth);
opsRouter.get("/auth/me", opsMeHandler);
opsRouter.get("/overview", opsOverviewHandler);
opsRouter.get("/stream", opsStreamHandler);
opsRouter.get("/agent/metrics", agentMetricsHandler);
opsRouter.get("/handover", handoverListHandler);
opsRouter.get("/brands", listBrandsHandler);
opsRouter.patch("/brands/:id", requireOpsRole("ops_lead", "admin"), updateBrandHandler);
opsRouter.get("/tms/metrics", tmsMetricsHandler);
opsRouter.get("/tms/writes", tmsWritesListHandler);
opsRouter.get("/tms/pincode/:pincode", tmsPincodeCheckHandler);
opsRouter.post("/tms/sync", requireOpsRole("ops_lead", "admin"), enqueueTmsSyncHandler);
opsRouter.post("/tms/reconcile", requireOpsRole("ops_lead", "admin"), enqueueTmsReconcileHandler);
opsRouter.post(
  "/conversations/:id/takeover",
  requireOpsRole("ops_agent", "ops_lead", "admin"),
  takeoverStartHandler,
);
opsRouter.post(
  "/conversations/:id/messages",
  requireOpsRole("ops_agent", "ops_lead", "admin"),
  takeoverMessageHandler,
);
opsRouter.post(
  "/conversations/:id/notes",
  requireOpsRole("ops_agent", "ops_lead", "admin"),
  takeoverNoteHandler,
);
opsRouter.post(
  "/conversations/:id/release",
  requireOpsRole("ops_agent", "ops_lead", "admin"),
  takeoverReleaseHandler,
);
