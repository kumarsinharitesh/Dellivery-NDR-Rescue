import type { NextFunction, Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";

const SAFE_CORRELATION_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function correlationIdMiddleware(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.header("x-correlation-id") ?? req.header("x-request-id");
  const correlationId = incoming && SAFE_CORRELATION_ID.test(incoming) ? incoming : uuidv4();
  req.correlationId = correlationId;
  res.setHeader("X-Correlation-Id", correlationId);
  next();
}
