import type { NextFunction, Request, Response } from "express";
import { redactValue } from "../utils/redact.js";

/**
 * Attaches a sanitized snapshot of request metadata for downstream logging
 * and audit hooks without mutating validated request bodies needed by handlers.
 */
export function piiRedactionMiddleware(req: Request, _res: Response, next: NextFunction): void {
  req.sanitizedQuery = redactValue(req.query);
  req.sanitizedBody = req.body ? redactValue(req.body) : undefined;
  next();
}
