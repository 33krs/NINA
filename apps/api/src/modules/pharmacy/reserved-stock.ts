import { PrescriptionStatus, Prisma } from '@prisma/client';
import { lockArticles } from './lots';
import {
  prepareEligibleBatches,
  type PersistedBatch,
} from './prepare-eligible-batches';

export interface MedicationStock {
  /** Units in batches that have not expired. */
  readonly eligible: number;
  /** Units that issued prescriptions hold reserved. May exceed `eligible`. */
  readonly reserved: number;
}

/** Units that issued prescriptions hold reserved, by medication. */
export async function reservedByMedication(
  tx: Pick<Prisma.TransactionClient, 'prescriptionItem'>,
  medicationIds: readonly string[],
): Promise<Map<string, number>> {
  const held = await tx.prescriptionItem.groupBy({
    by: ['medicationId'],
    where: {
      medicationId: { in: [...medicationIds] },
      prescription: { status: PrescriptionStatus.ISSUED },
    },
    _sum: { reservedQuantity: true },
  });
  return new Map(
    held.map((row) => [row.medicationId, row._sum.reservedQuantity ?? 0]),
  );
}

/**
 * Locks the batches of these medications until the transaction ends and reads
 * their stock. Every writer of reservations or stock takes this lock first, in
 * batch id order, so no unit is counted twice. The transaction must be READ
 * COMMITTED: what is read after the lock includes what the previous holder did.
 *
 * The articles are locked before the batches: a transfer may be moving a lot to
 * a batch that does not exist yet, and waiting for the old one alone would find
 * it empty and miss the new one.
 */
export async function lockMedicationStock(
  tx: Prisma.TransactionClient,
  medicationIds: readonly string[],
) {
  await lockArticles(tx, medicationIds);
  // Only a warehouse that is active and not storage-only dispenses. Its row is
  // share-locked with the batch (batches by id first, then warehouses): a change
  // of its state waits for this transaction, or is seen by it.
  const batches = await tx.$queryRaw<PersistedBatch[]>`
    SELECT b."id", b."medicationId", b."expirationDate", b."stock"
    FROM "Batch" b JOIN "Warehouse" w ON w."id" = b."warehouseId"
    WHERE b."medicationId" IN (${Prisma.join([...medicationIds])})
      AND w."isActive" AND NOT w."storageOnly"
    ORDER BY b."id" FOR UPDATE OF b FOR SHARE OF w
  `;
  // Read after the lock: waiting for it may cross midnight and expire a batch.
  const now = new Date();
  const held = await reservedByMedication(tx, medicationIds);
  const stock = new Map<string, MedicationStock>(
    medicationIds.map((medicationId) => [
      medicationId,
      {
        eligible: prepareEligibleBatches(batches, medicationId, now).reduce(
          (total, batch) => total + batch.stock,
          0,
        ),
        reserved: held.get(medicationId) ?? 0,
      },
    ]),
  );
  return { batches, stock, now };
}

/** Units nobody holds reserved. */
export const freeStock = ({ eligible, reserved }: MedicationStock) =>
  Math.max(0, eligible - reserved);
