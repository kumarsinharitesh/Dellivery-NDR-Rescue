import { Prisma, type PrismaClient } from "@prisma/client";
import crypto from "node:crypto";
import { getEnv } from "../config/env.js";
import type { TmsClient } from "../integrations/tms/client.js";
import type { TmsWebhookEnvelope } from "../integrations/tms/schemas.js";
import { encryptPii } from "../utils/crypto.js";
import { redactValue } from "../utils/redact.js";
import type { TmsIngestionService } from "./tmsIngestion.service.js";
import { recordTimelineEvent } from "./timeline.service.js";

export function deriveWebhookEventKey(payload: TmsWebhookEnvelope): string {
  const eventType = payload.event ?? payload.event_type ?? "ndr.created";
  if (payload.event_id) {
    return `${eventType}:${payload.event_id}`;
  }
  const ndrId = payload.data?.ndr_id ?? payload.ndr_id ?? "unknown";
  const awb = payload.data?.awb ?? payload.awb ?? "unknown";
  return crypto
    .createHash("sha256")
    .update(`${eventType}:${ndrId}:${awb}`, "utf8")
    .digest("hex");
}

export class TmsWebhookService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly tmsClient: TmsClient,
    private readonly ingestionService: TmsIngestionService,
  ) {}

  /**
   * Durably persists and deduplicates an incoming webhook BEFORE returning 202/200.
   * Processes immediately when full NDR payload is attached; otherwise queues targeted AWB lookup.
   */
  async acceptWebhook(payload: TmsWebhookEnvelope): Promise<{
    webhookEventId: string;
    duplicate: boolean;
    eventKey: string;
    jobId?: string;
  }> {
    const env = getEnv();
    const eventType = payload.event ?? payload.event_type ?? "ndr.created";
    const eventKey = deriveWebhookEventKey(payload);
    const ndrId = payload.data?.ndr_id ?? payload.ndr_id ?? null;
    const awb = payload.data?.awb ?? payload.awb ?? null;

    const existing = await this.prisma.tmsWebhookEvent.findUnique({ where: { eventKey } });
    if (existing) {
      return { webhookEventId: existing.id, duplicate: true, eventKey };
    }

    const row = await this.prisma.tmsWebhookEvent.create({
      data: {
        eventKey,
        eventType,
        ndrId,
        awb,
        payloadEnc: encryptPii(JSON.stringify(payload), env.APP_ENCRYPTION_KEY),
        payloadSanitized: redactValue(payload) as Prisma.InputJsonValue,
        status: "RECEIVED",
      },
    });

    // Enqueue durable processing on existing PostgreSQL job queue
    const job = await this.prisma.backgroundJob.upsert({
      where: { dedupeKey: `webhook:${eventKey}` },
      update: {},
      create: {
        jobType: "TMS_WEBHOOK_PROCESS",
        dedupeKey: `webhook:${eventKey}`,
        payloadJson: { webhookEventId: row.id },
        priority: 20, // High priority for low-latency webhooks
      },
    });

    return { webhookEventId: row.id, duplicate: false, eventKey, jobId: job.id };
  }

  async processStoredWebhook(webhookEventId: string, correlationId?: string): Promise<void> {
    const event = await this.prisma.tmsWebhookEvent.findUnique({ where: { id: webhookEventId } });
    if (!event || event.status === "PROCESSED") return;

    const { decryptPii } = await import("../utils/crypto.js");
    const env = getEnv();
    const payload = JSON.parse(
      decryptPii(event.payloadEnc, env.APP_ENCRYPTION_KEY),
    ) as TmsWebhookEnvelope;

    try {
      if (payload.data) {
        const result = await this.ingestionService.ingestNdrItem(payload.data, "WEBHOOK");
        await recordTimelineEvent(this.prisma, {
          shipmentId: result.shipmentId,
          ndrEventId: result.ndrEventId,
          dedupeKey: `webhook-received:${event.eventKey}`,
          eventType: "WEBHOOK_RECEIVED",
          actorType: "WEBHOOK",
          summary: `Webhook ${event.eventType} received and processed`,
          payload: { webhookEventId: event.id, eventType: event.eventType },
        });
      } else if (payload.awb) {
        const results = await this.ingestionService.syncByAwb(payload.awb, correlationId);
        for (const result of results) {
          await recordTimelineEvent(this.prisma, {
            shipmentId: result.shipmentId,
            ndrEventId: result.ndrEventId,
            dedupeKey: `webhook-received:${event.eventKey}:${result.ndrEventId}`,
            eventType: "WEBHOOK_RECEIVED",
            actorType: "WEBHOOK",
            summary: `Webhook ${event.eventType} triggered targeted AWB sync`,
            payload: { webhookEventId: event.id, eventType: event.eventType },
          });
        }
      }

      await this.prisma.tmsWebhookEvent.update({
        where: { id: event.id },
        data: { status: "PROCESSED", processedAt: new Date(), errorMessage: null },
      });
    } catch (err) {
      await this.prisma.tmsWebhookEvent.update({
        where: { id: event.id },
        data: {
          status: "FAILED",
          errorMessage: (err instanceof Error ? err.message : String(err)).slice(0, 500),
        },
      });
      throw err;
    }
  }

  /**
   * Registers webhook callback only when a valid public URL is configured,
   * and skips duplicate registrations recorded in `tms_sync_cursors`.
   */
  async registerIfConfigured(publicUrl: string, token?: string): Promise<{ registered: boolean; url: string }> {
    const targetUrl = token
      ? `${publicUrl.replace(/\/+$/, "")}/${encodeURIComponent(token)}`
      : publicUrl;

    const existing = await this.prisma.tmsSyncCursor.findUnique({
      where: {
        tenantKey_syncScope: {
          tenantKey: "default",
          syncScope: "webhook_registration",
        },
      },
    });
    if (existing?.status === "REGISTERED" && existing.lastError === targetUrl) {
      return { registered: false, url: publicUrl };
    }

    await this.tmsClient.registerWebhook(targetUrl);
    await this.prisma.tmsSyncCursor.upsert({
      where: {
        tenantKey_syncScope: {
          tenantKey: "default",
          syncScope: "webhook_registration",
        },
      },
      update: { status: "REGISTERED", lastCompletedAt: new Date(), lastError: targetUrl },
      create: {
        tenantKey: "default",
        syncScope: "webhook_registration",
        status: "REGISTERED",
        lastCompletedAt: new Date(),
        lastError: targetUrl,
      },
    });

    return { registered: true, url: publicUrl };
  }
}
