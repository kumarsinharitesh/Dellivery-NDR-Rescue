import {
  Prisma,
  type TmsActionType,
  type TmsWriteIntent,
  type PrismaClient,
} from "@prisma/client";
import crypto from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { getEnv } from "../config/env.js";
import type { TmsClient } from "../integrations/tms/client.js";
import { TmsApiError } from "../integrations/tms/retry.js";
import type { TmsMutationResponse, TmsShipmentResponse } from "../integrations/tms/schemas.js";
import { encryptPii } from "../utils/crypto.js";
import { ConflictError, NotFoundError } from "../utils/errors.js";
import { logger } from "../utils/logger.js";
import { redactValue } from "../utils/redact.js";
import { validateReattemptRequest } from "../validators/reattempt.validator.js";
import { recordTimelineEvent } from "./timeline.service.js";

export type TmsWritePayloadMap = {
  REATTEMPT: { date: string; slot: "morning" | "afternoon" | "evening"; note: string };
  ADDRESS_UPDATE: { line1: string; landmark: string; city: string; pincode: string };
  PREPAID_LINK: { mode: "prepaid" };
  RTO: { reason: string };
  OPT_OUT: Record<string, never>;
};

export function canonicalPayloadFingerprint(actionType: TmsActionType, payload: unknown): string {
  const sorted =
    payload && typeof payload === "object"
      ? Object.keys(payload as Record<string, unknown>)
          .sort()
          .reduce<Record<string, unknown>>((acc, key) => {
            acc[key] = (payload as Record<string, unknown>)[key];
            return acc;
          }, {})
      : payload;

  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ actionType, payload: sorted }), "utf8")
    .digest("hex");
}

function doesRemoteShipmentReflectIntent(
  intent: TmsWriteIntent,
  remote: TmsShipmentResponse,
  expectedPayload: Record<string, unknown> | null,
): boolean {
  switch (intent.actionType) {
    case "REATTEMPT": {
      if (remote.status !== "REATTEMPT_SCHEDULED" || !remote.next_attempt) return false;
      if (!expectedPayload) return true;
      return (
        remote.next_attempt.date === expectedPayload.date &&
        remote.next_attempt.slot === expectedPayload.slot
      );
    }
    case "ADDRESS_UPDATE": {
      if (!expectedPayload) return false;
      return (
        remote.address.pincode === expectedPayload.pincode &&
        remote.address.city === expectedPayload.city &&
        (expectedPayload.landmark ? remote.address.landmark === expectedPayload.landmark : true)
      );
    }
    case "PREPAID_LINK":
      return remote.payment_mode.toUpperCase().includes("PREPAID");
    case "RTO":
      return remote.status.toUpperCase().startsWith("RTO");
    case "OPT_OUT":
      return remote.opted_out === true;
    default:
      return false;
  }
}

export interface CreateIntentInput<K extends TmsActionType = TmsActionType> {
  shipmentId: string;
  ndrEventId?: string | null;
  conversationId?: string | null;
  actionType: K;
  logicalOperationKey: string;
  payload: TmsWritePayloadMap[K];
  now?: Date;
}

export class TmsWriteService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly tmsClient: TmsClient,
  ) {}

  /**
   * Persists a logical TMS write intent atomically BEFORE any remote TMS HTTP call.
   * - Reuses existing intent when logicalOperationKey + payloadFingerprint match.
   * - Rejects payload mutations for the same logicalOperationKey (ConflictError).
   * - Relies on PostgreSQL partial unique index `uq_active_reschedule_per_shipment`
   *   to block concurrent duplicate active REATTEMPT operations.
   */
  async createOrGetIntent<K extends TmsActionType>(
    input: CreateIntentInput<K>,
  ): Promise<{ intent: TmsWriteIntent; reused: boolean }> {
    const validatedPayload: unknown =
      input.actionType === "REATTEMPT"
        ? validateReattemptRequest(input.payload, input.now)
        : input.payload;

    const fingerprint = canonicalPayloadFingerprint(input.actionType, validatedPayload);
    const env = getEnv();

    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.tmsWriteIntent.findUnique({
          where: { logicalOperationKey: input.logicalOperationKey },
        });

        if (existing) {
          if (existing.payloadFingerprint && existing.payloadFingerprint !== fingerprint) {
            throw new ConflictError(
              `Payload fingerprint mismatch for logical operation ${input.logicalOperationKey}`,
            );
          }
          return { intent: existing, reused: true };
        }

        const intent = await tx.tmsWriteIntent.create({
          data: {
            shipmentId: input.shipmentId,
            ndrEventId: input.ndrEventId ?? null,
            conversationId: input.conversationId ?? null,
            actionType: input.actionType,
            logicalOperationKey: input.logicalOperationKey,
            idempotencyKey: `idem_${uuidv4()}`,
            payloadFingerprint: fingerprint,
            status: "PENDING",
            requestPayloadEnc: encryptPii(
              JSON.stringify(validatedPayload),
              env.APP_ENCRYPTION_KEY,
            ),
            requestPayloadSanitized: redactValue(validatedPayload) as Prisma.InputJsonValue,
          },
        });

        await recordTimelineEvent(tx, {
          shipmentId: input.shipmentId,
          ndrEventId: input.ndrEventId ?? null,
          dedupeKey: `tms-write-created:${intent.id}`,
          eventType: "TMS_WRITE_INITIATED",
          actorType: "SYSTEM",
          summary: `Queued idempotent TMS ${input.actionType} write`,
          payload: { writeIntentId: intent.id, actionType: input.actionType },
        });

        return { intent, reused: false };
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        // Check if it was a duplicate logicalOperationKey race or active reschedule conflict
        const existing = await this.prisma.tmsWriteIntent.findUnique({
          where: { logicalOperationKey: input.logicalOperationKey },
        });
        if (existing) {
          if (existing.payloadFingerprint && existing.payloadFingerprint !== fingerprint) {
            throw new ConflictError(
              `Payload fingerprint mismatch for logical operation ${input.logicalOperationKey}`,
            );
          }
          return { intent: existing, reused: true };
        }
        throw new ConflictError(
          "An active REATTEMPT reschedule operation already exists for this shipment.",
        );
      }
      throw err;
    }
  }

  /**
   * Executes a persisted `TmsWriteIntent` against the remote TMS using its immutable
   * `idempotencyKey`. On ambiguous network timeouts or lost responses, marks `UNKNOWN`
   * and NEVER mints a new idempotency key.
   */
  async executeIntent(
    intentId: string,
    correlationId?: string,
    now: Date = new Date(),
  ): Promise<TmsWriteIntent> {
    const intent = await this.prisma.tmsWriteIntent.findUnique({
      where: { id: intentId },
      include: { shipment: true },
    });
    if (!intent) {
      throw new NotFoundError(`TmsWriteIntent ${intentId} not found`);
    }
    if (intent.status === "SUCCEEDED" || intent.status === "FAILED") {
      return intent;
    }

    await this.prisma.tmsWriteIntent.update({
      where: { id: intent.id },
      data: { status: "IN_PROGRESS", attemptCount: { increment: 1 } },
    });

    const { decryptPii } = await import("../utils/crypto.js");
    const env = getEnv();
    const payload = intent.requestPayloadEnc
      ? (JSON.parse(decryptPii(intent.requestPayloadEnc, env.APP_ENCRYPTION_KEY)) as Record<
          string,
          unknown
        >)
      : {};

    const awb = intent.shipment.awb;

    try {
      let result: { data: TmsMutationResponse; status: number; attempts: number };

      switch (intent.actionType) {
        case "REATTEMPT": {
          const valid = validateReattemptRequest(payload, now);
          result = await this.tmsClient.scheduleReattempt(awb, valid, intent.idempotencyKey, {
            correlationId,
          });
          break;
        }
        case "ADDRESS_UPDATE": {
          const pincode = String(payload.pincode ?? "");
          const check = await this.tmsClient.checkPincode(pincode, { correlationId });
          if (!check.valid || !check.serviceable) {
            throw new TmsApiError(`Pincode ${pincode} is invalid or not serviceable`, {
              kind: "CLIENT_4XX",
              statusCode: 400,
              correlationId,
            });
          }
          await recordTimelineEvent(this.prisma, {
            shipmentId: intent.shipmentId,
            ndrEventId: intent.ndrEventId,
            dedupeKey: `pincode-verified:${intent.id}:${pincode}`,
            eventType: "PINCODE_VERIFIED",
            actorType: "TMS",
            summary: `Pincode ${pincode} verified serviceable before address update`,
            payload: { writeIntentId: intent.id, pincode, serviceable: true },
          });
          result = await this.tmsClient.updateAddress(
            awb,
            {
              line1: String(payload.line1 ?? ""),
              landmark: String(payload.landmark ?? ""),
              city: String(payload.city ?? ""),
              pincode,
            },
            intent.idempotencyKey,
            { correlationId },
          );
          break;
        }
        case "PREPAID_LINK": {
          result = await this.tmsClient.convertPaymentModeToPrepaid(awb, intent.idempotencyKey, {
            correlationId,
          });
          break;
        }
        case "RTO": {
          result = await this.tmsClient.confirmRto(
            awb,
            String(payload.reason ?? "Customer confirmed refusal"),
            intent.idempotencyKey,
            { correlationId },
          );
          break;
        }
        case "OPT_OUT": {
          result = await this.tmsClient.optOutShipment(awb, intent.idempotencyKey, {
            correlationId,
          });
          break;
        }
      }

      return this.markSucceeded(intent, result.data, result.status);
    } catch (err) {
      if (err instanceof TmsApiError && err.kind === "UNKNOWN_TIMEOUT") {
        return this.markUnknown(intent, err);
      }

      const statusCode = err instanceof TmsApiError ? err.statusCode : null;
      const errorCode = err instanceof TmsApiError ? err.kind : "UNEXPECTED_ERROR";
      return this.markFailed(intent, statusCode, errorCode, err instanceof Error ? err.message : String(err));
    }
  }

  private async markSucceeded(
    intent: TmsWriteIntent,
    remote: TmsMutationResponse,
    httpStatus: number,
  ): Promise<TmsWriteIntent> {
    const sanitizedResponse = redactValue({
      awb: remote.awb,
      status: remote.status,
      next_attempt: remote.next_attempt ?? null,
      payment_mode: remote.payment_mode,
      has_payment_link: Boolean(remote.payment_link),
      opted_out: remote.opted_out,
    }) as Prisma.InputJsonValue;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.tmsWriteIntent.update({
        where: { id: intent.id },
        data: {
          status: "SUCCEEDED",
          lastHttpStatus: httpStatus,
          responseSanitized: sanitizedResponse,
          lastErrorCode: null,
          nextRetryAt: null,
          succeededAt: new Date(),
        },
      });

      if (intent.actionType === "REATTEMPT") {
        await tx.shipment.update({
          where: { id: intent.shipmentId },
          data: { deliveryStatus: "REATTEMPT_SCHEDULED" },
        });
      } else if (intent.actionType === "RTO") {
        await tx.shipment.update({
          where: { id: intent.shipmentId },
          data: { deliveryStatus: "RTO_INITIATED" },
        });
      } else if (intent.actionType === "PREPAID_LINK") {
        await tx.shipment.update({
          where: { id: intent.shipmentId },
          data: { deliveryStatus: "PREPAID_LINK_PENDING" },
        });
      }

      if (intent.conversationId) {
        await tx.conversationOutcome.updateMany({
          where: { conversationId: intent.conversationId },
          data: { tmsSynced: true },
        });
      }

      await recordTimelineEvent(tx, {
        shipmentId: intent.shipmentId,
        ndrEventId: intent.ndrEventId,
        dedupeKey: `tms-write-succeeded:${intent.id}`,
        eventType: "TMS_WRITE_SUCCEEDED",
        actorType: "TMS",
        summary: `TMS ${intent.actionType} write confirmed (${remote.status})`,
        payload: { writeIntentId: intent.id, actionType: intent.actionType, remoteStatus: remote.status },
      });

      return updated;
    });
  }

  private async markUnknown(intent: TmsWriteIntent, err: TmsApiError): Promise<TmsWriteIntent> {
    logger.warn("TMS write outcome UNKNOWN; scheduling reconciliation", {
      writeIntentId: intent.id,
      actionType: intent.actionType,
      correlationId: err.correlationId,
    });

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.tmsWriteIntent.update({
        where: { id: intent.id },
        data: {
          status: "UNKNOWN",
          lastErrorCode: "UNKNOWN_TIMEOUT",
          nextRetryAt: new Date(Date.now() + 10_000),
        },
      });

      await recordTimelineEvent(tx, {
        shipmentId: intent.shipmentId,
        ndrEventId: intent.ndrEventId,
        dedupeKey: `tms-write-unknown:${intent.id}`,
        eventType: "TMS_WRITE_UNKNOWN",
        actorType: "SYSTEM",
        summary: `TMS ${intent.actionType} response lost/timed out; marked UNKNOWN for reconciliation`,
        payload: { writeIntentId: intent.id, actionType: intent.actionType },
      });

      return updated;
    });
  }

  private async markFailed(
    intent: TmsWriteIntent,
    statusCode: number | null,
    errorCode: string,
    message: string,
  ): Promise<TmsWriteIntent> {
    logger.error("TMS write failed", {
      writeIntentId: intent.id,
      actionType: intent.actionType,
      statusCode,
      errorCode,
    });

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.tmsWriteIntent.update({
        where: { id: intent.id },
        data: {
          status: "FAILED",
          lastHttpStatus: statusCode,
          lastErrorCode: errorCode,
        },
      });

      await recordTimelineEvent(tx, {
        shipmentId: intent.shipmentId,
        ndrEventId: intent.ndrEventId,
        dedupeKey: `tms-write-failed:${intent.id}:${intent.attemptCount}`,
        eventType: "TMS_WRITE_FAILED",
        actorType: "TMS",
        summary: `TMS ${intent.actionType} write failed (${errorCode})`,
        payload: { writeIntentId: intent.id, statusCode, errorCode, detail: message.slice(0, 200) },
      });

      return updated;
    });
  }

  /**
   * Lost-response reconciliation:
   * Moves UNKNOWN → RECONCILING, inspects `GET /v1/shipments/{awb}`,
   * resolves to SUCCEEDED if the mutation landed, or safely retries with the
   * EXACT SAME `idempotencyKey`.
   */
  async reconcileUnknownIntent(intentId: string, correlationId?: string): Promise<TmsWriteIntent> {
    const intent = await this.prisma.tmsWriteIntent.findUnique({
      where: { id: intentId },
      include: { shipment: true },
    });
    if (!intent) {
      throw new NotFoundError(`TmsWriteIntent ${intentId} not found`);
    }
    if (intent.status !== "UNKNOWN" && intent.status !== "RECONCILING") {
      return intent;
    }

    await this.prisma.tmsWriteIntent.update({
      where: { id: intent.id },
      data: { status: "RECONCILING", lastReconciledAt: new Date() },
    });

    const remote = await this.tmsClient.getShipment(intent.shipment.awb, { correlationId });
    const { decryptPii } = await import("../utils/crypto.js");
    const env = getEnv();
    const expectedPayload = intent.requestPayloadEnc
      ? (JSON.parse(decryptPii(intent.requestPayloadEnc, env.APP_ENCRYPTION_KEY)) as Record<
          string,
          unknown
        >)
      : null;

    if (doesRemoteShipmentReflectIntent(intent, remote, expectedPayload)) {
      await recordTimelineEvent(this.prisma, {
        shipmentId: intent.shipmentId,
        ndrEventId: intent.ndrEventId,
        dedupeKey: `tms-reconciled-confirmed:${intent.id}`,
        eventType: "TMS_RECONCILIATION",
        actorType: "SYSTEM",
        summary: `Reconciliation confirmed TMS ${intent.actionType} landed (${remote.status})`,
        payload: { writeIntentId: intent.id, outcome: "CONFIRMED_LANDED", remoteStatus: remote.status },
      });
      return this.markSucceeded(
        intent,
        {
          awb: remote.awb,
          status: remote.status,
          next_attempt: remote.next_attempt ?? null,
          address: remote.address,
          payment_mode: remote.payment_mode,
          payment_link: remote.payment_link ?? null,
          opted_out: remote.opted_out,
        },
        200,
      );
    }

    // Not reflected yet: reset to PENDING and retry using the exact same idempotencyKey.
    await recordTimelineEvent(this.prisma, {
      shipmentId: intent.shipmentId,
      ndrEventId: intent.ndrEventId,
      dedupeKey: `tms-reconciled-retry:${intent.id}:${intent.attemptCount}`,
      eventType: "TMS_RECONCILIATION",
      actorType: "SYSTEM",
      summary: `Reconciliation did not observe ${intent.actionType} on TMS; retrying with original idempotency key`,
      payload: { writeIntentId: intent.id, outcome: "RETRY_SAME_KEY", remoteStatus: remote.status },
    });

    await this.prisma.tmsWriteIntent.update({
      where: { id: intent.id },
      data: { status: "PENDING", nextRetryAt: new Date() },
    });

    return this.executeIntent(intent.id, correlationId);
  }
}
