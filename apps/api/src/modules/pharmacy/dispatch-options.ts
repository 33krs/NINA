import type { Prisma } from '@prisma/client';
import { prepareEligibleBatches } from './prepare-eligible-batches';
import { freeStock, reservedByMedication } from './reserved-stock';

interface OptionItem {
  readonly id: string;
  readonly medicationId: string;
  readonly quantity: number;
  readonly deliveredQuantity: number;
  readonly reservedQuantity: number;
  /** What can be delivered today. */
  readonly dueQuantity: number;
}

/**
 * The warehouses that dispense and, per item, the lots they offer, the first to
 * expire first, and how much of what is due each can deliver today.
 */
export async function dispatchOptions(
  tx: Prisma.TransactionClient,
  items: readonly OptionItem[],
) {
  const medicationIds = items.map((item) => item.medicationId);
  const warehouses = await tx.warehouse.findMany({
    where: { isActive: true, storageOnly: false },
    select: { id: true, code: true, name: true },
    orderBy: { code: 'asc' },
  });
  const batches = await tx.batch.findMany({
    where: {
      medicationId: { in: medicationIds },
      warehouseId: { in: warehouses.map((warehouse) => warehouse.id) },
    },
    select: {
      id: true,
      medicationId: true,
      warehouseId: true,
      lotNumber: true,
      expirationDate: true,
      stock: true,
    },
    orderBy: [{ expirationDate: 'asc' }, { id: 'asc' }],
  });
  const now = new Date();
  const reserved = await reservedByMedication(tx, medicationIds, now);

  return {
    warehouses,
    items: items.map((item) => {
      const { medicationId } = item;
      const pending = item.quantity - item.deliveredQuantity;
      const offered = new Set(
        prepareEligibleBatches(batches, medicationId, now).map(({ id }) => id),
      );
      const lots = batches.filter((batch) => offered.has(batch.id));
      const eligible = lots.reduce((total, lot) => total + lot.stock, 0);
      // What it holds plus what nobody holds; a medication goes in one item.
      const usable =
        item.reservedQuantity +
        freeStock({ eligible, reserved: reserved.get(medicationId) ?? 0 });
      return {
        itemId: item.id,
        pendingQuantity: pending,
        dueQuantity: item.dueQuantity,
        // A dispatch takes from one warehouse, so each has its own limit.
        deliverableByWarehouse: warehouses.flatMap(({ id }) => {
          const held = lots.filter((lot) => lot.warehouseId === id);
          if (held.length === 0) return [];
          const stock = held.reduce((total, lot) => total + lot.stock, 0);
          return [
            {
              warehouseId: id,
              quantity: Math.min(item.dueQuantity, stock, usable),
            },
          ];
        }),
        lots: lots.map((lot) => ({
          batchId: lot.id,
          warehouseId: lot.warehouseId,
          lotNumber: lot.lotNumber,
          expirationDate: lot.expirationDate,
          stock: lot.stock,
        })),
      };
    }),
  };
}
