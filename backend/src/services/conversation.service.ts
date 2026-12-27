import type { ControlMode, ConversationState } from "@prisma/client";
import { getPrisma } from "../config/prisma.js";
import { NotFoundError } from "../utils/errors.js";

export async function listConversations(params: {
  page: number;
  limit: number;
  state?: ConversationState;
  controlMode?: ControlMode;
}) {
  const prisma = getPrisma();
  const where = {
    ...(params.state ? { state: params.state } : {}),
    ...(params.controlMode ? { controlMode: params.controlMode } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.conversation.findMany({
      where,
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        state: true,
        controlMode: true,
        detectedLanguage: true,
        reminderCount: true,
        lastCustomerMsgAt: true,
        closedAt: true,
        updatedAt: true,
        ndrEvent: {
          select: {
            id: true,
            ndrId: true,
            reasonCode: true,
            shipment: {
              select: {
                awb: true,
                brand: true,
                addressCity: true,
                deliveryStatus: true,
              },
            },
          },
        },
        outcome: {
          select: {
            action: true,
            confirmedByCustomer: true,
            tmsSynced: true,
          },
        },
      },
    }),
    prisma.conversation.count({ where }),
  ]);

  return { items, page: params.page, limit: params.limit, total };
}

export async function getConversationSafeView(conversationId: string) {
  const prisma = getPrisma();
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true,
      state: true,
      controlMode: true,
      detectedLanguage: true,
      reminderCount: true,
      collectedSlotsJson: true,
      proposedActionJson: true,
      lastCustomerMsgAt: true,
      createdAt: true,
      updatedAt: true,
      ndrEvent: {
        select: {
          ndrId: true,
          reasonCode: true,
          attemptNo: true,
          shipment: {
            select: {
              awb: true,
              brand: true,
              codAmountInr: true,
              addressCity: true,
              itemsJson: true,
              deliveryStatus: true,
            },
          },
        },
      },
      messages: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          direction: true,
          senderType: true,
          channel: true,
          bodyRedacted: true,
          language: true,
          createdAt: true,
        },
      },
      outcome: {
        select: {
          action: true,
          confirmedByCustomer: true,
          tmsSynced: true,
        },
      },
    },
  });

  if (!conversation) {
    throw new NotFoundError("Conversation not found");
  }
  return conversation;
}
