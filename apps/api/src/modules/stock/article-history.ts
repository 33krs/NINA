import type { StockMovementType } from '@prisma/client';

export interface HistoryWarehouse {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

/** A lot of the article as it is now. */
export interface HistoryBatch {
  readonly id: string;
  readonly lotNumber: string;
  /** YYYY-MM-DD. */
  readonly expirationDate: string;
  readonly stock: number;
  readonly warehouse: HistoryWarehouse;
}

/** One recorded change of the units of a lot; positive when they enter it. */
export interface StockChange {
  readonly id: string;
  readonly kind:
    'RECEPTION' | 'DISPATCH' | 'REVERSAL' | 'MOVEMENT' | 'ANNULMENT';
  readonly at: Date;
  /** The reception, movement or prescription behind it, by its number. */
  readonly reference: { readonly id: string; readonly number: number };
  readonly movementType: StockMovementType | null;
  readonly batchId: string;
  readonly quantity: number;
  /** One side of a transfer, which leaves the article with the same units. */
  readonly betweenLots?: boolean;
}

export interface HistoryFilter {
  readonly warehouseId?: string;
  readonly lotNumber?: string;
  /** The first instant shown. */
  readonly since?: Date;
  /** The first instant no longer shown. */
  readonly before?: Date;
}

export interface HistoryLine {
  readonly id: string;
  readonly kind: StockChange['kind'] | 'OPENING';
  readonly at: Date | null;
  readonly reference: StockChange['reference'] | null;
  readonly movementType: StockMovementType | null;
  readonly warehouse: HistoryWarehouse | null;
  readonly lotNumber: string | null;
  readonly expirationDate: string | null;
  readonly quantity: number;
  /** Units held by the chosen lots after this line. */
  readonly balance: number;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The "Bincard" of an article (docs/pharmacy-inventory.md), newest first. The
 * balances are worked out back from the stock of today, so they always agree
 * with it; what no record explains is in the opening line, listed last.
 */
export function articleHistory(
  batches: readonly HistoryBatch[],
  changes: readonly StockChange[],
  { warehouseId, lotNumber, since, before }: HistoryFilter,
): HistoryLine[] {
  const chosen = new Map(
    batches
      .filter(
        (batch) =>
          (!warehouseId || batch.warehouse.id === warehouseId) &&
          (!lotNumber || batch.lotNumber === lotNumber),
      )
      .map((batch) => [batch.id, batch]),
  );
  const own = changes
    .filter((change) => chosen.has(change.batchId))
    .map((change) => ({ ...change, batch: chosen.get(change.batchId)! }))
    // At one instant units leave before they arrive, as in a transfer.
    .sort(
      (a, b) =>
        a.at.getTime() - b.at.getTime() ||
        Math.sign(a.quantity) - Math.sign(b.quantity) ||
        compare(a.batch.lotNumber, b.batch.lotNumber) ||
        compare(a.id, b.id),
    );
  const sinceStart = own.filter((change) => !since || change.at >= since);

  const held = [...chosen.values()].reduce(
    (sum, batch) => sum + batch.stock,
    0,
  );
  const opening = sinceStart.reduce(
    (balance, change) => balance - change.quantity,
    held,
  );

  let balance = opening;
  const lines: HistoryLine[] = [
    {
      id: 'opening',
      kind: 'OPENING',
      at: null,
      reference: null,
      movementType: null,
      warehouse: null,
      lotNumber: null,
      expirationDate: null,
      quantity: opening,
      balance,
    },
  ];
  for (const change of sinceStart) {
    const { batch, id, kind, at, reference, movementType, quantity } = change;
    if (before && at >= before) break;
    balance += quantity;
    lines.push({
      id,
      kind,
      at,
      reference,
      movementType,
      warehouse: batch.warehouse,
      lotNumber: batch.lotNumber,
      expirationDate: batch.expirationDate,
      quantity,
      balance,
    });
  }
  return lines.reverse();
}
