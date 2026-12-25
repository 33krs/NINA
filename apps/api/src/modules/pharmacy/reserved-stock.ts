import { PrescriptionStatus, Prisma } from '@prisma/client';
import { dispenses, lockLots } from './lots';
import { notExpired } from './prescription-validity';
import { prepareEligibleBatches } from './prepare-eligible-batches';

export interface MedicationStock {
  /** Units in batches that have not expired. */
  readonly eligible: number;
  /** Units that open prescriptions hold reserved. May exceed `eligible`. */
  readonly reserved: number;
}

/**
 * Units that prescriptions hold reserved, by medication: the issued ones that
 * have not expired at `now`.
 */
export async function reservedByMedication(
  tx: Pick<Prisma.TransactionClient, 'prescriptionItem'>,
  medicationIds: readonly string[],
  now = new Date(),
): Promise<Map<string, number>> {
  const held = await tx.prescriptionItem.groupBy({
    by: ['medicationId'],
    where: {
      medicationId: { in: [...medicationIds] },
      prescription: {
        status: PrescriptionStatus.ISSUED,
        ...notExpired(now),
      },
    },
    _sum: { reservedQuantity: true },
  });
  return new Map(
    held.map((row) => [row.medicationId, row._sum.reservedQuantity ?? 0]),
  );
}

/**
 * Locks the batches of these medications until the transaction ends and reads
 * the stock of those that dispense. Every writer of reservations or stock takes
 * this lock first (`lockLots`), so no unit is counted twice. The transaction
 * must be READ COMMITTED: what is read after the lock includes what the previous
 * holder did.
 *
 * The articles are locked before the batches: a transfer may be moving a lot to
 * a batch that does not exist yet, and waiting for the old one alone would find
 * it empty and miss the new one.
 */
export async function lockMedicationStock(
  tx: Prisma.TransactionClient,
  medicationIds: readonly string[],
  alsoWarehouses: readonly string[] = [],
) {
  const { lots, warehouses } = await lockLots(
    tx,
    medicationIds,
    alsoWarehouses,
  );
  // The state of a warehouse is read under its lock: a change of it waits for
  // this transaction, or is seen by it.
  const batches = lots.filter((lot) =>
    dispenses(warehouses.get(lot.warehouseId)!),
  );
  // Read after the lock: waiting for it may cross midnight and expire a batch.
  const now = new Date();
  const held = await reservedByMedication(tx, medicationIds, now);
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
  return { batches, stock, now, warehouses };
}

/** Units nobody holds reserved. */
export const freeStock = ({ eligible, reserved }: MedicationStock) =>
  Math.max(0, eligible - reserved);
