import { Router } from "express";
import { createEvalConversation, postEvalMessage } from "../controllers/eval.controller.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const evalRouter = Router();

evalRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});

evalRouter.post("/conversations", asyncHandler(createEvalConversation));
evalRouter.post("/conversations/:id/messages", asyncHandler(postEvalMessage));
