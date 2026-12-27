import { Router } from "express";
import { analyticsRouter } from "./analytics.routes.js";
import { conversationsRouter } from "./conversations.routes.js";
import { healthRouter } from "./health.routes.js";
import { internalRouter } from "./internal.routes.js";
import { ndrRouter } from "./ndr.routes.js";
import { opsRouter } from "./ops.routes.js";
import { shipmentsRouter } from "./shipments.routes.js";
import { voiceRouter } from "./voice.routes.js";
import { webhooksRouter } from "./webhooks.routes.js";

export const apiV1Router = Router();

apiV1Router.use("/health", healthRouter);
apiV1Router.use("/shipments", shipmentsRouter);
apiV1Router.use("/ndr", ndrRouter);
apiV1Router.use("/conversations", conversationsRouter);
apiV1Router.use("/ops", opsRouter);
apiV1Router.use("/analytics", analyticsRouter);
apiV1Router.use("/voice", voiceRouter);
apiV1Router.use("/webhooks", webhooksRouter);
apiV1Router.use("/internal", internalRouter);
