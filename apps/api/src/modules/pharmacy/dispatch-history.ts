import type { Prisma } from '@prisma/client';

const SELECT = {
  id: true,
  dispensedAt: true,
  dispensedBy: { select: { id: true, username: true } },
  warehouse: { select: { id: true, code: true, name: true } },
  recipientRut: true,
  recipientName: true,
  recipientRelationship: true,
  homeDeliveryBy: true,
  homeDeliveryAt: true,
  allocations: {
    select: {
      prescriptionItemId: true,
      batchId: true,
      quantity: true,
      batch: { select: { lotNumber: true, expirationDate: true } },
    },
    orderBy: [{ prescriptionItemId: 'asc' }, { batchId: 'asc' }],
  },
  shortages: {
    select: { prescriptionItemId: true, reason: true },
    orderBy: { prescriptionItemId: 'asc' },
  },
} satisfies Prisma.PrescriptionDispensingSelect;

/**
 * The deliveries of a prescription, oldest first. Those made one item at a time
 * have no warehouse, receiver or reasons.
 */
export async function dispatchesOf(
  tx: Pick<Prisma.TransactionClient, 'prescriptionDispensing'>,
  prescriptionId: string,
) {
  const rows = await tx.prescriptionDispensing.findMany({
    where: { prescriptionId },
    select: SELECT,
    orderBy: [{ dispensedAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map((row) => ({
    id: row.id,
    dispensedAt: row.dispensedAt,
    dispensedBy: row.dispensedBy,
    warehouse: row.warehouse,
    recipient:
      row.recipientRut === null
        ? null
        : {
            rut: row.recipientRut,
            name: row.recipientName,
            relationship: row.recipientRelationship,
          },
    homeDelivery:
      row.homeDeliveryBy === null
        ? null
        : { responsible: row.homeDeliveryBy, at: row.homeDeliveryAt },
    lines: row.allocations.map(
      ({ prescriptionItemId, batch, ...allocation }) => ({
        itemId: prescriptionItemId,
        ...allocation,
        ...batch,
      }),
    ),
    shortages: row.shortages.map(({ prescriptionItemId, reason }) => ({
      itemId: prescriptionItemId,
      reason,
    })),
  }));
}
