import type { ControlMode, NdrReasonCode, NdrState, PaymentMode, Prisma } from "@prisma/client";
import { getPrisma } from "../config/prisma.js";
import { NotFoundError } from "../utils/errors.js";

export async function listNdrEvents(params: {
  page: number;
  limit: number;
  state?: NdrState;
  reasonCode?: NdrReasonCode;
  brand?: string;
  search?: string;
  language?: string;
  paymentMode?: PaymentMode;
  controlMode?: ControlMode;
  from?: Date;
  to?: Date;
}) {
  const prisma = getPrisma();
  const where: Prisma.NdrEventWhereInput = {
    ...(params.state ? { state: params.state } : {}),
    ...(params.reasonCode ? { reasonCode: params.reasonCode } : {}),
    ...(params.language ? { preferredLanguage: params.language } : {}),
    ...(params.from || params.to
      ? {
          attemptedAt: {
            ...(params.from ? { gte: params.from } : {}),
            ...(params.to ? { lte: params.to } : {}),
          },
        }
      : {}),
    ...(params.brand || params.search || params.paymentMode
      ? {
          shipment: {
            ...(params.brand ? { brand: params.brand } : {}),
            ...(params.paymentMode ? { paymentMode: params.paymentMode } : {}),
            ...(params.search
              ? { awb: { contains: params.search.trim(), mode: "insensitive" } }
              : {}),
          },
        }
      : {}),
    ...(params.controlMode ? { conversation: { controlMode: params.controlMode } } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.ndrEvent.findMany({
      where,
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      orderBy: [{ attemptedAt: "desc" }, { id: "asc" }],
      select: {
        id: true,
        ndrId: true,
        reasonCode: true,
        courierRemark: true,
        attemptNo: true,
        attemptedAt: true,
        preferredLanguage: true,
        state: true,
        resolutionOutcome: true,
        slaDueAt: true,
        resolvedAt: true,
        updatedAt: true,
        shipment: {
          select: {
            id: true,
            awb: true,
            brand: true,
            paymentMode: true,
            codAmountInr: true,
            addressCity: true,
            addressPincode: true,
            deliveryStatus: true,
          },
        },
        conversation: {
          select: {
            id: true,
            state: true,
            controlMode: true,
            detectedLanguage: true,
            humanTakeovers: {
              where: { status: "ACTIVE" },
              take: 1,
              select: { operatorName: true },
            },
          },
        },
        voiceCalls: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { status: true, provider: true },
        },
      },
    }),
    prisma.ndrEvent.count({ where }),
  ]);

  return { items, page: params.page, limit: params.limit, total };
}

export async function getNdrEventById(id: string) {
  const prisma = getPrisma();
  const ndr = await prisma.ndrEvent.findUnique({
    where: { id },
    include: {
      shipment: {
        select: {
          id: true,
          awb: true,
          brand: true,
          paymentMode: true,
          codAmountInr: true,
          addressCity: true,
          addressPincode: true,
          deliveryStatus: true,
          itemsJson: true,
          timelineEvents: {
            orderBy: { occurredAt: "asc" },
            select: {
              id: true,
              eventType: true,
              actorType: true,
              summary: true,
              payloadSanitized: true,
              occurredAt: true,
            },
          },
          tmsWriteIntents: {
            orderBy: { updatedAt: "desc" },
            select: {
              id: true,
              actionType: true,
              status: true,
              idempotencyKey: true,
              attemptCount: true,
              lastHttpStatus: true,
              lastErrorCode: true,
              requestPayloadSanitized: true,
              responseSanitized: true,
              updatedAt: true,
            },
          },
          voiceCalls: {
            orderBy: { createdAt: "desc" },
            select: {
              id: true,
              provider: true,
              status: true,
              providerSubmitStatus: true,
              languageCode: true,
              durationSec: true,
              failureReason: true,
              initiatedAt: true,
              completedAt: true,
            },
          },
        },
      },
      conversation: {
        select: {
          id: true,
          state: true,
          controlMode: true,
          detectedLanguage: true,
          script: true,
          reminderCount: true,
          lastCustomerMsgAt: true,
          proposedActionJson: true,
          outcome: {
            select: {
              action: true,
              confirmedByCustomer: true,
              tmsSynced: true,
              reasonSummary: true,
            },
          },
          messages: {
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              direction: true,
              senderType: true,
              bodyRedacted: true,
              language: true,
              createdAt: true,
            },
          },
          humanTakeovers: {
            orderBy: { takenOverAt: "desc" },
            take: 3,
            select: {
              id: true,
              operatorName: true,
              status: true,
              reason: true,
              notes: true,
              takenOverAt: true,
              releasedAt: true,
            },
          },
        },
      },
    },
  });

  if (!ndr) {
    throw new NotFoundError("NDR event not found");
  }
  return ndr;
}
