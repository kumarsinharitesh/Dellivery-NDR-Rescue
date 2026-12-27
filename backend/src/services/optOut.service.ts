import type { PrismaClient } from "@prisma/client";
import { recordTimelineEvent } from "./timeline.service.js";
import type { TmsWriteService } from "./tmsWrite.service.js";

export interface OptOutResult {
  optOutId: string;
  tmsWriteIntentId: string;
  cancelledJobs: number;
  cancelledVoiceCalls: number;
}

/**
 * Dual opt-out coordinator:
 * 1. Permanently suppresses the customer's phone_hash locally (cross-AWB).
 * 2. Cancels queued reminders & pending voice jobs.
 * 3. Creates & executes an idempotent AWB-scoped TMS opt-out write intent.
 * Local suppression persists permanently even if the remote TMS call fails temporarily.
 */
export class OptOutService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly tmsWriteService: TmsWriteService,
  ) {}

  async recordStopOptOut(input: {
    shipmentId: string;
    ndrEventId?: string | null;
    conversationId?: string | null;
    source?: string;
    correlationId?: string;
  }): Promise<OptOutResult> {
    const shipment = await this.prisma.shipment.findUnique({
      where: { id: input.shipmentId },
    });
    if (!shipment) {
      throw new Error(`Shipment ${input.shipmentId} not found`);
    }

    const ndrRecord = input.ndrEventId
      ? await this.prisma.ndrEvent.findUnique({ where: { id: input.ndrEventId } })
      : null;

    const { optOut, cancelledJobs, cancelledVoiceCalls } = await this.prisma.$transaction(
      async (tx) => {
        const optOutRow = await tx.optOut.upsert({
          where: {
            tenantKey_phoneHash: {
              tenantKey: shipment.tenantKey,
              phoneHash: shipment.customerPhoneHash,
            },
          },
          update: {},
          create: {
            tenantKey: shipment.tenantKey,
            phoneHash: shipment.customerPhoneHash,
            phoneEnc: shipment.customerPhoneEnc,
            source: input.source ?? "CHAT_STOP",
            triggerNdrId: ndrRecord?.ndrId ?? null,
            tmsSyncState: "PENDING",
          },
        });

        // Cancel pending reminders and voice jobs for this shipment
        const jobCancel = await tx.backgroundJob.updateMany({
          where: {
            shipmentId: shipment.id,
            status: "PENDING",
            jobType: { in: ["REMINDER_CHECK", "OUTREACH_INIT", "VOICE_FALLBACK"] },
          },
          data: { status: "CANCELLED", lastError: "Cancelled due to customer STOP opt-out" },
        });

        const voiceCancel = await tx.voiceCall.updateMany({
          where: {
            shipmentId: shipment.id,
            status: { in: ["NOT_REQUIRED", "QUEUED"] },
          },
          data: { status: "OPTED_OUT" },
        });

        if (input.ndrEventId) {
          await tx.ndrEvent.update({
            where: { id: input.ndrEventId },
            data: { state: "OPTED_OUT", resolutionOutcome: "OPT_OUT", resolvedAt: new Date() },
          });
        }

        if (input.conversationId) {
          await tx.conversation.update({
            where: { id: input.conversationId },
            data: { state: "OPTED_OUT", closedAt: new Date() },
          });
        }

        await recordTimelineEvent(tx, {
          shipmentId: shipment.id,
          ndrEventId: input.ndrEventId ?? null,
          dedupeKey: `opt-out-recorded:${shipment.tenantKey}:${shipment.customerPhoneHash}:${shipment.id}`,
          eventType: "OPT_OUT_RECORDED",
          actorType: "CUSTOMER",
          summary: "Permanent phone-hash opt-out recorded; pending reminders and voice jobs cancelled",
          payload: {
            optOutId: optOutRow.id,
            cancelledJobs: jobCancel.count,
            cancelledVoiceCalls: voiceCancel.count,
          },
        });

        return {
          optOut: optOutRow,
          cancelledJobs: jobCancel.count,
          cancelledVoiceCalls: voiceCancel.count,
        };
      },
    );

    const { intent } = await this.tmsWriteService.createOrGetIntent({
      shipmentId: shipment.id,
      ndrEventId: input.ndrEventId ?? null,
      conversationId: input.conversationId ?? null,
      actionType: "OPT_OUT",
      logicalOperationKey: `opt-out:${shipment.awb}`,
      payload: {},
    });

    const executed = await this.tmsWriteService.executeIntent(intent.id, input.correlationId);

    await this.prisma.optOut.update({
      where: { id: optOut.id },
      data: {
        tmsSyncState:
          executed.status === "SUCCEEDED"
            ? "SYNCED"
            : executed.status === "FAILED"
              ? "FAILED"
              : "PENDING",
      },
    });

    return {
      optOutId: optOut.id,
      tmsWriteIntentId: intent.id,
      cancelledJobs,
      cancelledVoiceCalls,
    };
  }
}
