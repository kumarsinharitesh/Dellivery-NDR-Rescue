import type { NextFunction, Request, Response } from "express";
import type { AnyZodObject } from "zod";
import { BadRequestError } from "../utils/errors.js";

interface ValidationSchemas {
  body?: AnyZodObject;
  query?: AnyZodObject;
  params?: AnyZodObject;
}

export function validateRequest(schemas: ValidationSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (schemas.params) {
      const parsed = schemas.params.safeParse(req.params);
      if (!parsed.success) {
        return next(new BadRequestError("Invalid path parameters", parsed.error.flatten().fieldErrors));
      }
      req.params = parsed.data;
    }

    if (schemas.query) {
      const parsed = schemas.query.safeParse(req.query);
      if (!parsed.success) {
        return next(new BadRequestError("Invalid query parameters", parsed.error.flatten().fieldErrors));
      }
      req.query = parsed.data;
    }

    if (schemas.body) {
      const parsed = schemas.body.safeParse(req.body);
      if (!parsed.success) {
        return next(new BadRequestError("Invalid request body", parsed.error.flatten().fieldErrors));
      }
      req.body = parsed.data;
    }

    next();
  };
}
