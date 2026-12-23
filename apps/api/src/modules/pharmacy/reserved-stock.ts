import { PrescriptionStatus, Prisma } from '@prisma/client';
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

/**
 * Locks the batches of these medications until the transaction ends and reads
 * their stock. Every writer of reservations or stock takes this lock first, in
 * batch id order, so no unit is counted twice. The transaction must be READ
 * COMMITTED: what is read after the lock includes what the previous holder did.
 */
export async function lockMedicationStock(
  tx: Prisma.TransactionClient,
  medicationIds: readonly string[],
) {
  const batches = await tx.$queryRaw<PersistedBatch[]>`
    SELECT "id", "medicationId", "expirationDate", "stock" FROM "Batch"
    WHERE "medicationId" IN (${Prisma.join([...medicationIds])})
    ORDER BY "id" FOR UPDATE
  `;
  // Read after the lock: waiting for it may cross midnight and expire a batch.
  const now = new Date();
  const held = await tx.prescriptionItem.groupBy({
    by: ['medicationId'],
    where: {
      medicationId: { in: [...medicationIds] },
      prescription: { status: PrescriptionStatus.ISSUED },
    },
    _sum: { reservedQuantity: true },
  });
  const stock = new Map<string, MedicationStock>(
    medicationIds.map((medicationId) => [
      medicationId,
      {
        eligible: prepareEligibleBatches(batches, medicationId, now).reduce(
          (total, batch) => total + batch.stock,
          0,
        ),
        reserved:
          held.find((row) => row.medicationId === medicationId)?._sum
            .reservedQuantity ?? 0,
      },
    ]),
  );
  return { batches, stock, now };
}

/** Units nobody holds reserved. */
export const freeStock = ({ eligible, reserved }: MedicationStock) =>
  Math.max(0, eligible - reserved);
