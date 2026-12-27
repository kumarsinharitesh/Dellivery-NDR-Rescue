import { z } from "zod";

export const uuidParamSchema = z.object({
  id: z.string().uuid("Must be a valid UUID"),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const ndrListQuerySchema = paginationQuerySchema.extend({
  state: z
    .enum(["NEW", "PROCESSING", "CONTACT_PENDING", "CONTACTED", "RESOLVED", "NEEDS_HUMAN", "OPTED_OUT"])
    .optional(),
  reasonCode: z
    .enum([
      "CUSTOMER_NOT_REACHABLE",
      "ADDRESS_ISSUE",
      "FUTURE_DELIVERY_REQUESTED",
      "CUSTOMER_REFUSED",
      "COD_NOT_READY",
    ])
    .optional(),
  brand: z.string().min(1).max(120).optional(),
  search: z.string().min(1).max(120).optional(),
  language: z.string().min(1).max(30).optional(),
  paymentMode: z.enum(["COD", "PREPAID"]).optional(),
  controlMode: z.enum(["AI", "HUMAN"]).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

export const shipmentListQuerySchema = paginationQuerySchema.extend({
  brand: z.string().min(1).max(120).optional(),
  deliveryStatus: z
    .enum([
      "PENDING",
      "OUT_FOR_DELIVERY",
      "FAILED_ATTEMPT",
      "REATTEMPT_SCHEDULED",
      "PREPAID_LINK_PENDING",
      "DELIVERED",
      "RTO_INITIATED",
      "RTO_COMPLETED",
    ])
    .optional(),
});

export const conversationListQuerySchema = paginationQuerySchema.extend({
  state: z
    .enum([
      "CREATED",
      "ACTIVE",
      "WAITING_CUSTOMER",
      "COLLECTING_INFO",
      "AWAITING_CONFIRMATION",
      "PROCESSING_TMS",
      "RESOLVED",
      "NEEDS_HUMAN",
      "CLOSED",
      "OPTED_OUT",
    ])
    .optional(),
  controlMode: z.enum(["AI", "HUMAN"]).optional(),
});

export const tmsWebhookBodySchema = z.object({
  ndr_id: z.string().min(1),
  awb: z.string().min(1),
  event_type: z.string().optional(),
  payload: z.record(z.unknown()).optional(),
});
