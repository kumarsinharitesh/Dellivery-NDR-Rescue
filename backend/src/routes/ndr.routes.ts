import { Router } from "express";
import { ndrGetHandler, ndrListHandler } from "../controllers/resource.controllers.js";
import { requireOpsAuth } from "../middleware/auth.js";
import { validateRequest } from "../middleware/validate.js";
import { ndrListQuerySchema, uuidParamSchema } from "../validators/common.validators.js";

export const ndrRouter = Router();
ndrRouter.use(requireOpsAuth);
ndrRouter.get("/", validateRequest({ query: ndrListQuerySchema }), ndrListHandler);
ndrRouter.get("/:id", validateRequest({ params: uuidParamSchema }), ndrGetHandler);
