import { Prisma, type DeliveryStatus, type PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { getEnv } from "../config/env.js";
import type { TmsClient } from "../integrations/tms/client.js";
import type { TmsNdrItem, TmsShipmentResponse } from "../integrations/tms/schemas.js";
import { encryptPii, hashPhone } from "../utils/crypto.js";
import { logger } from "../utils/logger.js";
import { recordTimelineEvent } from "./timeline.service.js";

function derivePhonePepper(): string {
  const env = getEnv();
  if (env.PHONE_HASH_PEPPER) return env.PHONE_HASH_PEPPER;
  return crypto
    .createHmac("sha256", env.APP_ENCRYPTION_KEY)
    .update("phone-hash-pepper-v1", "utf8")
    .digest("hex");
}

export function computeNdrFingerprint(item: TmsNdrItem): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        ndr_id: item.ndr_id,
        awb: item.awb,
        reason_code: item.reason_code,
        attempt_no: item.attempt_no,
        attempted_at: item.attempted_at,
        payment_mode: item.payment_mode,
        cod_amount: item.cod_amount,
      }),
      "utf8",
    )
    .digest("hex");
}

function mapTmsDeliveryStatus(tmsStatus: string): DeliveryStatus {
  switch (tmsStatus.toUpperCase()) {
    case "REATTEMPT_SCHEDULED":
      return "REATTEMPT_SCHEDULED";
    case "DELIVERED":
      return "DELIVERED";
    case "RTO_CONFIRMED":
    case "RTO_INITIATED":
      return "RTO_INITIATED";
    case "RTO_COMPLETED":
      return "RTO_COMPLETED";
    case "OUT_FOR_DELIVERY":
      return "OUT_FOR_DELIVERY";
    case "NDR":
      return "FAILED_ATTEMPT";
    default:
      return "PENDING";
  }
}

export interface IngestResult {
  shipmentId: string;
  ndrEventId: string;
  created: boolean;
  optedOut: boolean;
}

export class TmsIngestionService {
  private readonly tenantKey: string;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly tmsClient: TmsClient,
    tenantKey = "default",
  ) {
    this.tenantKey = tenantKey;
  }

  async ingestNdrItem(
    item: TmsNdrItem,
    source: "POLL" | "WEBHOOK" | "TARGETED_AWB" | "SANDBOX",
  ): Promise<IngestResult> {
    const env = getEnv();
    const pepper = derivePhonePepper();
    const phoneHash = hashPhone(item.customer.phone, pepper);
    const fingerprint = computeNdrFingerprint(item);
    const attemptedAt = new Date(item.attempted_at);
    const slaDueAt = new Date(attemptedAt.getTime() + 30 * 60_000);

    const paymentMode = item.payment_mode === "PREPAID" ? "PREPAID" : "COD";

    return this.prisma.$transaction(async (tx) => {
      const existingOptOut = await tx.optOut.findUnique({
        where: {
          tenantKey_phoneHash: {
            tenantKey: this.tenantKey,
            phoneHash,
          },
        },
      });

      const shipment = await tx.shipment.upsert({
        where: { awb: item.awb },
        update: {
          latestAttemptNo: Math.max(item.attempt_no, 1),
          addressCity: item.address.city,
          addressPincode: item.address.pincode,
        },
        create: {
          tenantKey: this.tenantKey,
          awb: item.awb,
          brand: item.brand,
          paymentMode,
          codAmountInr: item.cod_amount,
          customerPhoneHash: phoneHash,
          customerNameEnc: encryptPii(item.customer.name, env.APP_ENCRYPTION_KEY),
          customerPhoneEnc: encryptPii(item.customer.phone, env.APP_ENCRYPTION_KEY),
          addressLine1Enc: encryptPii(item.address.line1, env.APP_ENCRYPTION_KEY),
          addressCity: item.address.city,
          addressPincode: item.address.pincode,
          itemsJson: item.items as Prisma.InputJsonValue,
          deliveryStatus: "FAILED_ATTEMPT",
          latestAttemptNo: item.attempt_no,
        },
      });

      const existingNdr = await tx.ndrEvent.findUnique({
        where: { ndrId: item.ndr_id },
      });

      if (existingNdr) {
        return {
          shipmentId: shipment.id,
          ndrEventId: existingNdr.id,
          created: false,
          optedOut: existingNdr.state === "OPTED_OUT" || Boolean(existingOptOut),
        };
      }

      const ndr = await tx.ndrEvent.create({
        data: {
          ndrId: item.ndr_id,
          shipmentId: shipment.id,
          reasonCode: item.reason_code,
          courierRemark: item.courier_remark,
          attemptNo: item.attempt_no,
          attemptedAt,
          preferredLanguage: item.customer.preferred_language ?? null,
          state: existingOptOut ? "OPTED_OUT" : "NEW",
          resolutionOutcome: existingOptOut ? "OPT_OUT" : null,
          source,
          payloadFingerprint: fingerprint,
          slaDueAt,
        },
      });

      await recordTimelineEvent(tx, {
        shipmentId: shipment.id,
        ndrEventId: ndr.id,
        dedupeKey: `ndr-imported:${item.ndr_id}`,
        eventType: source === "WEBHOOK" ? "NDR_CREATED" : "NDR_IMPORTED",
        actorType: source === "WEBHOOK" ? "WEBHOOK" : "POLLER",
        summary: `NDR ${item.ndr_id} ingested via ${source} (${item.reason_code}, attempt ${item.attempt_no})`,
        payload: { ndrId: item.ndr_id, reasonCode: item.reason_code, source },
        occurredAt: attemptedAt,
      });

      if (existingOptOut) {
        await recordTimelineEvent(tx, {
          shipmentId: shipment.id,
          ndrEventId: ndr.id,
          dedupeKey: `ndr-suppressed-optout:${item.ndr_id}`,
          eventType: "OPT_OUT_SUPPRESSED",
          actorType: "SYSTEM",
          summary: "Automated outreach suppressed due to existing permanent phone opt-out",
          payload: { ndrId: item.ndr_id },
        });
      }

      return {
        shipmentId: shipment.id,
        ndrEventId: ndr.id,
        created: true,
        optedOut: Boolean(existingOptOut),
      };
    });
  }

  /**
   * Paginates through TMS NDR feed (`open` or `closed`) stopping cleanly at `next_page = null`.
   * Persists cursor progress in `tms_sync_cursors` so interrupted syncs resume safely.
   */
  async syncNdrFeed(
    status: "open" | "closed",
    options: {
      syncScope: string;
      perPage?: number;
      maxPages?: number;
      resumeFromCursor?: boolean;
      correlationId?: string;
    },
  ): Promise<{ pagesFetched: number; ingested: number; created: number; complete: boolean }> {
    const perPage = options.perPage ?? 50;
    const maxPages = options.maxPages ?? 50;

    const existingCursor = await this.prisma.tmsSyncCursor.upsert({
      where: {
        tenantKey_syncScope: {
          tenantKey: this.tenantKey,
          syncScope: options.syncScope,
        },
      },
      update: { status: "RUNNING", lastStartedAt: new Date(), lastError: null },
      create: {
        tenantKey: this.tenantKey,
        syncScope: options.syncScope,
        status: "RUNNING",
        lastStartedAt: new Date(),
      },
    });

    let page =
      options.resumeFromCursor && existingCursor.nextPage && existingCursor.nextPage > 0
        ? existingCursor.nextPage
        : 1;
    let pagesFetched = 0;
    let ingested = 0;
    let created = 0;
    let complete = false;
    const seenPages = new Set<number>();

    try {
      while (pagesFetched < maxPages) {
        if (seenPages.has(page)) {
          throw new Error(`Detected malformed repeating next_page=${page} in ${options.syncScope}`);
        }
        seenPages.add(page);

        const response = await this.tmsClient.listNdrPage(status, page, perPage, {
          correlationId: options.correlationId,
        });
        pagesFetched += 1;

        for (const item of response.data) {
          const result = await this.ingestNdrItem(item, "POLL");
          ingested += 1;
          if (result.created) created += 1;
        }

        const nextPage = response.next_page;
        if (nextPage !== null && nextPage <= page) {
          throw new Error(
            `Malformed non-advancing next_page=${nextPage} returned on page ${page}`,
          );
        }

        await this.prisma.tmsSyncCursor.update({
          where: { id: existingCursor.id },
          data: {
            lastPage: page,
            nextPage,
            totalReported: response.total,
            recordsIngested: { increment: response.data.length },
          },
        });

        if (nextPage === null) {
          complete = true;
          break;
        }
        page = nextPage;
      }

      await this.prisma.tmsSyncCursor.update({
        where: { id: existingCursor.id },
        data: {
          status: complete ? "COMPLETED" : "PARTIAL",
          nextPage: complete ? null : page,
          lastCompletedAt: new Date(),
          lastError: null,
        },
      });

      logger.info("TMS NDR sync finished", {
        correlationId: options.correlationId,
        syncScope: options.syncScope,
        status,
        pagesFetched,
        ingested,
        created,
        complete,
      });

      return { pagesFetched, ingested, created, complete };
    } catch (err) {
      await this.prisma.tmsSyncCursor.update({
        where: { id: existingCursor.id },
        data: {
          status: "FAILED",
          lastError: (err instanceof Error ? err.message : String(err)).slice(0, 500),
        },
      });
      throw err;
    }
  }

  async syncByAwb(awb: string, correlationId?: string): Promise<IngestResult[]> {
    const response = await this.tmsClient.getNdrByAwb(awb, { correlationId });
    const results: IngestResult[] = [];
    for (const item of response.data) {
      results.push(await this.ingestNdrItem(item, "TARGETED_AWB"));
    }
    return results;
  }

  async syncShipmentStatus(
    awb: string,
    correlationId?: string,
  ): Promise<{ shipment: TmsShipmentResponse; statusChanged: boolean }> {
    const remote = await this.tmsClient.getShipment(awb, { correlationId });
    const mappedStatus = mapTmsDeliveryStatus(remote.status);

    const local = await this.prisma.shipment.findUnique({ where: { awb } });
    if (!local) {
      return { shipment: remote, statusChanged: false };
    }

    const statusChanged = local.deliveryStatus !== mappedStatus;
    if (statusChanged) {
      await this.prisma.$transaction(async (tx) => {
        await tx.shipment.update({
          where: { id: local.id },
          data: {
            deliveryStatus: mappedStatus,
            deliveredAt: mappedStatus === "DELIVERED" ? new Date() : local.deliveredAt,
          },
        });
        await recordTimelineEvent(tx, {
          shipmentId: local.id,
          dedupeKey: `delivery-status:${awb}:${mappedStatus}`,
          eventType: "DELIVERY_STATUS_CHANGED",
          actorType: "TMS",
          summary: `Delivery status updated from ${local.deliveryStatus} to ${mappedStatus}`,
          payload: { previousStatus: local.deliveryStatus, newStatus: mappedStatus },
        });
      });
    }

    return { shipment: remote, statusChanged };
  }
}
