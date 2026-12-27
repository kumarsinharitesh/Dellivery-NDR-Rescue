import { z } from "zod";

export const tmsReasonCodeSchema = z.enum([
  "CUSTOMER_NOT_REACHABLE",
  "ADDRESS_ISSUE",
  "FUTURE_DELIVERY_REQUESTED",
  "CUSTOMER_REFUSED",
  "COD_NOT_READY",
]);

export const tmsItemSchema = z.object({
  sku: z.string(),
  name: z.string(),
  qty: z.number().int().positive(),
});

export const tmsCustomerSchema = z.object({
  name: z.string(),
  phone: z.string(),
  preferred_language: z.string().nullable().optional(),
});

export const tmsAddressSchema = z.object({
  line1: z.string(),
  landmark: z.string().nullable().optional(),
  city: z.string(),
  pincode: z.string(),
});

export const tmsNdrItemSchema = z.object({
  ndr_id: z.string().min(1),
  awb: z.string().min(1),
  brand: z.string().min(1),
  reason_code: tmsReasonCodeSchema,
  courier_remark: z.string().default(""),
  attempt_no: z.number().int().min(1),
  attempted_at: z.string().min(1),
  payment_mode: z.enum(["COD", "PREPAID", "PREPAID_PENDING"]).default("COD"),
  cod_amount: z.number().int().nonnegative().default(0),
  customer: tmsCustomerSchema,
  address: tmsAddressSchema,
  items: z.array(tmsItemSchema).default([]),
});

export const tmsNdrListResponseSchema = z.object({
  data: z.array(tmsNdrItemSchema),
  page: z.number().int().min(1),
  per_page: z.number().int().min(1),
  total: z.number().int().nonnegative(),
  next_page: z.number().int().min(1).nullable(),
});

export const tmsTimelineEntrySchema = z.object({
  at: z.string(),
  event: z.string(),
  detail: z.string().nullable().optional(),
});

export const tmsNextAttemptSchema = z.object({
  date: z.string(),
  slot: z.string(),
});

export const tmsShipmentResponseSchema = z.object({
  awb: z.string().min(1),
  brand: z.string().min(1),
  status: z.string().min(1),
  payment_mode: z.string().min(1),
  cod_amount: z.number().int().nonnegative(),
  address: tmsAddressSchema,
  next_attempt: tmsNextAttemptSchema.nullable().optional(),
  opted_out: z.boolean().default(false),
  payment_link: z.string().nullable().optional(),
  timeline: z.array(tmsTimelineEntrySchema).default([]),
});

export const tmsMutationResponseSchema = z.object({
  awb: z.string().min(1),
  status: z.string().min(1),
  next_attempt: tmsNextAttemptSchema.nullable().optional(),
  address: tmsAddressSchema,
  payment_mode: z.string().min(1),
  payment_link: z.string().nullable().optional(),
  opted_out: z.boolean().default(false),
});

export const tmsPincodeResponseSchema = z.object({
  pincode: z.string().min(1),
  valid: z.boolean(),
  serviceable: z.boolean(),
});

export const tmsTenantResponseSchema = z.object({
  tenant_id: z.string().min(1),
  api_key: z.string().min(1),
  ndr_events: z.number().int().nonnegative().optional(),
});

export const tmsWebhookRegistrationSchema = z.object({
  url: z.string().url(),
});

/**
 * Webhook payload schema for `ndr.created` events.
 * Uses passthrough only for forward-compatible inspection while strictly validating core fields.
 */
export const tmsWebhookEnvelopeSchema = z
  .object({
    event: z.string().min(1).optional(),
    event_type: z.string().min(1).optional(),
    event_id: z.string().min(1).optional(),
    data: tmsNdrItemSchema.optional(),
    ndr_id: z.string().min(1).optional(),
    awb: z.string().min(1).optional(),
    timestamp: z.string().optional(),
  })
  .refine(
    (payload) => Boolean(payload.data || (payload.ndr_id && payload.awb)),
    "Webhook payload must include either `data` (full NDR object) or `ndr_id` and `awb`.",
  );

export type TmsNdrItem = z.infer<typeof tmsNdrItemSchema>;
export type TmsNdrListResponse = z.infer<typeof tmsNdrListResponseSchema>;
export type TmsShipmentResponse = z.infer<typeof tmsShipmentResponseSchema>;
export type TmsMutationResponse = z.infer<typeof tmsMutationResponseSchema>;
export type TmsPincodeResponse = z.infer<typeof tmsPincodeResponseSchema>;
export type TmsWebhookEnvelope = z.infer<typeof tmsWebhookEnvelopeSchema>;
