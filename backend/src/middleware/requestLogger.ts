import type { NextFunction, Request, Response } from "express";
import { logger } from "../utils/logger.js";

export function requestLoggerMiddleware(req: Request, res: Response, next: NextFunction): void {
  const start = Date.now();
  res.on("finish", () => {
    logger.info("HTTP request completed", {
      correlationId: req.correlationId,
      method: req.method,
      path: req.originalUrl.split("?")[0],
      statusCode: res.statusCode,
      durationMs: Date.now() - start,
      query: req.sanitizedQuery,
    });
  });
  next();
}
