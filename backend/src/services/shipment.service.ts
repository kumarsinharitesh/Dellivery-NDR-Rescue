import type { DeliveryStatus } from "@prisma/client";
import { getPrisma } from "../config/prisma.js";
import { NotFoundError } from "../utils/errors.js";

export async function listShipments(params: {
  page: number;
  limit: number;
  brand?: string;
  deliveryStatus?: DeliveryStatus;
}) {
  const prisma = getPrisma();
  const where = {
    ...(params.brand ? { brand: params.brand } : {}),
    ...(params.deliveryStatus ? { deliveryStatus: params.deliveryStatus } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.shipment.findMany({
      where,
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        awb: true,
        brand: true,
        paymentMode: true,
        codAmountInr: true,
        addressCity: true,
        addressPincode: true,
        itemsJson: true,
        deliveryStatus: true,
        latestAttemptNo: true,
        deliveredAt: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.shipment.count({ where }),
  ]);

  return { items, page: params.page, limit: params.limit, total };
}

export async function getShipmentById(id: string) {
  const prisma = getPrisma();
  const shipment = await prisma.shipment.findUnique({
    where: { id },
    select: {
      id: true,
      awb: true,
      brand: true,
      paymentMode: true,
      codAmountInr: true,
      addressCity: true,
      addressPincode: true,
      itemsJson: true,
      deliveryStatus: true,
      latestAttemptNo: true,
      deliveredAt: true,
      createdAt: true,
      updatedAt: true,
      ndrEvents: {
        orderBy: { attemptedAt: "desc" },
        select: {
          id: true,
          ndrId: true,
          reasonCode: true,
          courierRemark: true,
          attemptNo: true,
          attemptedAt: true,
          state: true,
          resolutionOutcome: true,
        },
      },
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
    },
  });

  if (!shipment) {
    throw new NotFoundError("Shipment not found");
  }
  return shipment;
}
