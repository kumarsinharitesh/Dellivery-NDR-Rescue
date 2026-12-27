import { Router } from "express";
import {
  shipmentsGetHandler,
  shipmentsListHandler,
} from "../controllers/resource.controllers.js";
import { requireOpsAuth } from "../middleware/auth.js";
import { validateRequest } from "../middleware/validate.js";
import { shipmentListQuerySchema, uuidParamSchema } from "../validators/common.validators.js";

export const shipmentsRouter = Router();
shipmentsRouter.use(requireOpsAuth);
shipmentsRouter.get("/", validateRequest({ query: shipmentListQuerySchema }), shipmentsListHandler);
shipmentsRouter.get("/:id", validateRequest({ params: uuidParamSchema }), shipmentsGetHandler);
