import type { Prisma } from '@prisma/client';
import {
  hasCalendarDate,
  prepareEligibleBatches,
  type PersistedBatch,
} from './prepare-eligible-batches';
import { reservedByMedication } from './reserved-stock';

export interface WarehouseUse {
  readonly isActive: boolean;
  readonly storageOnly: boolean;
}

/** Only a warehouse that is active and not storage-only dispenses. */
export const dispenses = ({ isActive, storageOnly }: WarehouseUse) =>
  isActive && !storageOnly;

export interface LocatedBatch extends PersistedBatch {
  readonly warehouse: WarehouseUse;
}

/** Units of each medication that can be delivered at `now`. */
function eligibleUnits(batches: readonly LocatedBatch[], now: Date) {
  const usable = batches.filter(
    (batch) => hasCalendarDate(batch) && dispenses(batch.warehouse),
  );
  return (medicationId: string) =>
    prepareEligibleBatches(usable, medicationId, now).reduce(
      (total, batch) => total + batch.stock,
      0,
    );
}

/**
 * Whether going from `before` to `after` would leave a medication that loses
 * deliverable units with fewer than issued prescriptions hold reserved: the
 * stock is what was promised to them. Stock that is expired, empty or in a
 * warehouse that does not dispense promises nothing, so losing it never counts.
 *
 * `before` has every batch of the medications involved, locked by the caller;
 * `now` is read after those locks, because waiting for them may cross midnight.
 */
export async function breaksReservations(
  tx: Pick<Prisma.TransactionClient, 'prescriptionItem'>,
  before: readonly LocatedBatch[],
  after: readonly LocatedBatch[],
  now: Date,
): Promise<boolean> {
  const [had, has] = [eligibleUnits(before, now), eligibleUnits(after, now)];
  const losing = [...new Set(before.map((batch) => batch.medicationId))].filter(
    (medicationId) => has(medicationId) < had(medicationId),
  );
  if (!losing.length) return false;
  const reserved = await reservedByMedication(tx, losing);
  return losing.some(
    (medicationId) => (reserved.get(medicationId) ?? 0) > has(medicationId),
  );
}
