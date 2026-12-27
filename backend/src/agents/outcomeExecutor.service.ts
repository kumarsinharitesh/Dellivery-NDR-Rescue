import type { BrandConfig, Conversation, NdrEvent, PrismaClient, Shipment } from "@prisma/client";
import type { TmsClient } from "../integrations/tms/client.js";
import type { TmsWriteService } from "../services/tmsWrite.service.js";
import { validateReattemptRequest } from "../validators/reattempt.validator.js";

export type ProposedAction =
  | {
      type: "REATTEMPT";
      date: string;
      slot: "morning" | "afternoon" | "evening";
      note: string;
    }
  | {
      type: "ADDRESS_UPDATE";
      pincodeVerified: boolean;
      addressRefReady: boolean;
    }
  | {
      type: "PREPAID_LINK";
      mode: "prepaid";
    }
  | {
      type: "RTO";
      reason: string;
    };

export interface ExecutionOutcome {
  executed: boolean;
  status: "SUCCEEDED" | "UNKNOWN" | "FAILED" | "BLOCKED";
  writeIntentId?: string;
  remoteStatus?: string;
  paymentLink?: string | null;
  blockReason?: string;
}

/**
 * Backend-authoritative outcome executor.
 * Always reuses Phase 2 `TmsWriteService` — never calls raw TMS mutation endpoints directly.
 */
export class OutcomeExecutorService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly tmsWriteService: TmsWriteService,
    private readonly tmsClient: TmsClient,
  ) {}

  async executeConfirmedProposal(params: {
    conversation: Conversation;
    ndrEvent: NdrEvent;
    shipment: Shipment;
    brandConfig: BrandConfig | null;
    proposal: ProposedAction;
    addressOverride?: { line1: string; landmark: string; city: string; pincode: string };
    correlationId?: string;
    now?: Date;
  }): Promise<ExecutionOutcome> {
    const { conversation, ndrEvent, shipment, brandConfig, proposal } = params;

    // 1. Human takeover & opt-out gates
    if (conversation.controlMode === "HUMAN") {
      return { executed: false, status: "BLOCKED", blockReason: "HUMAN_TAKEOVER_ACTIVE" };
    }
    const optedOut = await this.prisma.optOut.findUnique({
      where: {
        tenantKey_phoneHash: {
          tenantKey: shipment.tenantKey,
          phoneHash: shipment.customerPhoneHash,
        },
      },
    });
    if (optedOut) {
      return { executed: false, status: "BLOCKED", blockReason: "CUSTOMER_OPTED_OUT" };
    }

    // 2. Brand policy gates (global safety always overrides brand preferences)
    if (proposal.type === "PREPAID_LINK" && brandConfig && !brandConfig.allowPrepaidSwitch) {
      return { executed: false, status: "BLOCKED", blockReason: "BRAND_DISALLOWS_PREPAID_SWITCH" };
    }
    if (proposal.type === "ADDRESS_UPDATE" && brandConfig && !brandConfig.allowAddressUpdate) {
      return { executed: false, status: "BLOCKED", blockReason: "BRAND_DISALLOWS_ADDRESS_UPDATE" };
    }

    // 3. Action-specific authoritative validation + idempotent Phase 2 write
    if (proposal.type === "REATTEMPT") {
      const valid = validateReattemptRequest(
        { date: proposal.date, slot: proposal.slot, note: proposal.note },
        params.now,
      );
      const { intent } = await this.tmsWriteService.createOrGetIntent({
        shipmentId: shipment.id,
        ndrEventId: ndrEvent.id,
        conversationId: conversation.id,
        actionType: "REATTEMPT",
        logicalOperationKey: `reattempt:${shipment.awb}:${conversation.id}`,
        payload: valid,
        now: params.now,
      });
      const result = await this.tmsWriteService.executeIntent(
        intent.id,
        params.correlationId,
        params.now,
      );
      return this.mapIntentResult(result);
    }

    if (proposal.type === "ADDRESS_UPDATE") {
      if (!params.addressOverride) {
        return { executed: false, status: "BLOCKED", blockReason: "MISSING_SECURE_ADDRESS_FORM" };
      }
      const pinCheck = await this.tmsClient.checkPincode(params.addressOverride.pincode, {
        correlationId: params.correlationId,
      });
      if (!pinCheck.valid || !pinCheck.serviceable) {
        return { executed: false, status: "BLOCKED", blockReason: "PINCODE_NOT_SERVICEABLE" };
      }
      const { intent } = await this.tmsWriteService.createOrGetIntent({
        shipmentId: shipment.id,
        ndrEventId: ndrEvent.id,
        conversationId: conversation.id,
        actionType: "ADDRESS_UPDATE",
        logicalOperationKey: `address:${shipment.awb}:${conversation.id}`,
        payload: params.addressOverride,
      });
      const result = await this.tmsWriteService.executeIntent(
        intent.id,
        params.correlationId,
        params.now,
      );
      return this.mapIntentResult(result);
    }

    if (proposal.type === "PREPAID_LINK") {
      const { intent } = await this.tmsWriteService.createOrGetIntent({
        shipmentId: shipment.id,
        ndrEventId: ndrEvent.id,
        conversationId: conversation.id,
        actionType: "PREPAID_LINK",
        logicalOperationKey: `prepaid:${shipment.awb}:${conversation.id}`,
        payload: { mode: "prepaid" },
      });
      const result = await this.tmsWriteService.executeIntent(
        intent.id,
        params.correlationId,
        params.now,
      );
      const responseObj =
        result.responseSanitized && typeof result.responseSanitized === "object"
          ? (result.responseSanitized as Record<string, unknown>)
          : null;
      return {
        ...this.mapIntentResult(result),
        // Never invent a payment link — only report boolean flag from actual TMS response!
        paymentLink:
          typeof responseObj?.payment_link === "string" ? responseObj.payment_link : null,
      };
    }

    // RTO
    const { intent } = await this.tmsWriteService.createOrGetIntent({
      shipmentId: shipment.id,
      ndrEventId: ndrEvent.id,
      conversationId: conversation.id,
      actionType: "RTO",
      logicalOperationKey: `rto:${shipment.awb}:${conversation.id}`,
      payload: { reason: proposal.reason },
    });
    const result = await this.tmsWriteService.executeIntent(intent.id, params.correlationId);
    return this.mapIntentResult(result);
  }

  private mapIntentResult(intent: {
    id: string;
    status: string;
    responseSanitized: unknown;
  }): ExecutionOutcome {
    const remoteStatus =
      intent.responseSanitized && typeof intent.responseSanitized === "object"
        ? String((intent.responseSanitized as Record<string, unknown>).status ?? "")
        : undefined;

    if (intent.status === "SUCCEEDED") {
      return { executed: true, status: "SUCCEEDED", writeIntentId: intent.id, remoteStatus };
    }
    if (intent.status === "UNKNOWN" || intent.status === "RECONCILING") {
      return { executed: true, status: "UNKNOWN", writeIntentId: intent.id, remoteStatus };
    }
    return { executed: true, status: "FAILED", writeIntentId: intent.id, remoteStatus };
  }
}
