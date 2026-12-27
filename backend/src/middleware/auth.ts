import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { getEnv } from "../config/env.js";
import { ForbiddenError, UnauthorizedError } from "../utils/errors.js";

export type OpsRole = "ops_agent" | "ops_lead" | "admin";

export interface OpsActor {
  sub: string;
  name: string;
  role: OpsRole;
}

export interface CustomerActor {
  conversationId: string;
  scope: "customer_chat";
}

function extractBearerToken(req: Request): string | null {
  const header = req.header("authorization");
  if (header) {
    const [scheme, token] = header.split(" ");
    if (scheme?.toLowerCase() === "bearer" && token) return token;
  }
  // Allow EventSource SSE connections to authenticate using `?access_token=` on GET /stream
  if (req.path === "/stream" && typeof req.query.access_token === "string" && req.query.access_token) {
    return req.query.access_token;
  }
  return null;
}

export function requireOpsAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!token) {
    return next(new UnauthorizedError("Missing Bearer token for operations endpoint"));
  }

  try {
    const payload = jwt.verify(token, getEnv().JWT_SECRET) as Partial<OpsActor>;
    if (!payload.sub || !payload.role || !["ops_agent", "ops_lead", "admin"].includes(payload.role)) {
      return next(new UnauthorizedError("Invalid operations token claims"));
    }
    req.opsActor = {
      sub: payload.sub,
      name: payload.name ?? payload.sub,
      role: payload.role,
    };
    next();
  } catch {
    next(new UnauthorizedError("Invalid or expired operations token"));
  }
}

export function requireOpsRole(...allowedRoles: OpsRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.opsActor) {
      return next(new UnauthorizedError("Operations authentication required"));
    }
    if (!allowedRoles.includes(req.opsActor.role)) {
      return next(new ForbiddenError(`Requires one of roles: ${allowedRoles.join(", ")}`));
    }
    next();
  };
}

export function requireCustomerToken(req: Request, _res: Response, next: NextFunction): void {
  const token = extractBearerToken(req) ?? req.header("x-conversation-token") ?? null;
  if (!token) {
    return next(new UnauthorizedError("Missing customer conversation token"));
  }

  try {
    const payload = jwt.verify(token, getEnv().CUSTOMER_TOKEN_SECRET) as Partial<CustomerActor>;
    if (!payload.conversationId || payload.scope !== "customer_chat") {
      return next(new UnauthorizedError("Invalid customer conversation token"));
    }
    req.customerActor = {
      conversationId: payload.conversationId,
      scope: "customer_chat",
    };
    next();
  } catch {
    next(new UnauthorizedError("Invalid or expired customer conversation token"));
  }
}
