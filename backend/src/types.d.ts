import type { CustomerActor, OpsActor } from "./middleware/auth.js";

declare global {
  namespace Express {
    interface Request {
      correlationId?: string;
      sanitizedQuery?: unknown;
      sanitizedBody?: unknown;
      opsActor?: OpsActor;
      customerActor?: CustomerActor;
    }
  }
}

export {};
