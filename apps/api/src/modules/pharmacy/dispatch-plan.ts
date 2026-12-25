import { ConflictException, NotFoundException } from '@nestjs/common';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { prepareEligibleBatches } from './prepare-eligible-batches';
import { freeStock, type MedicationStock } from './reserved-stock';
import type { LocatedLot } from './lots';

/** The reasons RAYEN takes for delivering less than what is pending. */
export const SHORTAGE_REASONS = [
  'OUT_OF_STOCK',
  'PATIENT_REFUSES',
  'PATIENT_HAS_TREATMENT',
] as const;

export type ShortageReason = (typeof SHORTAGE_REASONS)[number];

export interface DispatchItem {
  readonly id: string;
  readonly medicationId: string;
  readonly pending: number;
  readonly reservedQuantity: number;
  /** What can be delivered now; all that is pending unless said. */
  readonly due?: number;
  /**
   * The units of the delivery still to come, on an item delivered by periods:
   * it holds them, with what is left short, as far as free stock goes.
   */
  readonly upcoming?: number;
}

export interface RequestedItem {
  readonly itemId: string;
  readonly lots: readonly { batchId: string; quantity: number }[];
  readonly reason?: ShortageReason;
}

/** The stock as read under its lock: `batches` of warehouses that dispense. */
export interface Shelf {
  readonly warehouseId: string;
  readonly batches: readonly LocatedLot[];
  readonly stock: ReadonlyMap<string, MedicationStock>;
  readonly now: Date;
}

export interface DispatchPlan {
  readonly lines: { itemId: string; batchId: string; quantity: number }[];
  readonly shortages: { itemId: string; reason: ShortageReason }[];
  /** The items whose reservation changes, with what they keep. */
  readonly reservations: { itemId: string; reservedQuantity: number }[];
  /** Nothing is left pending. */
  readonly complete: boolean;
}

const conflict = (code: keyof typeof ApiErrorCode, message: string) =>
  new ConflictException(apiError(ApiErrorCode[code], message));

const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

/** What an item holds after it delivers, or null when that does not change. */
function reservationAfter(
  {
    item,
    quantity,
    due,
  }: { item: DispatchItem; quantity: number; due: number },
  shelf: Shelf,
): number | null {
  const held = item.reservedQuantity;
  if (item.upcoming === undefined)
    return quantity > 0 && held > 0 ? Math.max(0, held - quantity) : null;
  // What it held stays; the rest of what it wants comes from free stock only.
  const wanted = due - quantity + item.upcoming;
  const kept = Math.min(wanted, Math.max(0, held - quantity));
  const { eligible, reserved } = shelf.stock.get(item.medicationId)!;
  const free = freeStock({
    eligible: eligible - quantity,
    reserved: reserved - held + kept,
  });
  return kept + Math.min(wanted - kept, free);
}

/**
 * What a dispatch of the whole prescription writes, or why it is refused. It is
 * all or nothing: every item with something pending is delivered up to that, or
 * says why not.
 */
export function planDispatch(
  items: readonly DispatchItem[],
  requested: readonly RequestedItem[],
  shelf: Shelf,
): DispatchPlan {
  const asked = new Map(requested.map((entry) => [entry.itemId, entry]));
  const known = new Set(items.map((item) => item.id));
  if (requested.some(({ itemId }) => !known.has(itemId)))
    throw new NotFoundException(
      apiError(
        ApiErrorCode.PRESCRIPTION_ITEM_NOT_FOUND,
        'Item does not belong to prescription',
      ),
    );

  const delivered = items.map((item) => {
    const entry = asked.get(item.id);
    const lots = entry?.lots ?? [];
    const quantity = sum(lots.map((lot) => lot.quantity));
    const due = item.due ?? item.pending;
    // By periods less than what is pending can be due, and is then the limit.
    const byPeriods = due < item.pending;
    if (quantity > due)
      throw conflict(
        'DISPENSING_EXCEEDS_PENDING',
        byPeriods
          ? 'Requested quantity exceeds what is due'
          : 'Requested quantity exceeds pending quantity',
      );
    if (quantity < due && !entry?.reason)
      throw conflict(
        'DISPENSING_REASON_REQUIRED',
        `An item delivered below what is ${byPeriods ? 'due' : 'pending'} needs a reason`,
      );
    if (quantity === due && entry?.reason)
      throw conflict(
        'DISPENSING_REASON_NOT_EXPECTED',
        'An item delivered whole takes no reason',
      );
    return { item, lots, quantity, due, reason: entry?.reason };
  });

  // What the chosen warehouse offers: neither expired nor empty.
  const here = shelf.batches.filter(
    (batch) => batch.warehouseId === shelf.warehouseId,
  );
  const offered = new Map<string, { medicationId: string; left: number }>();
  for (const medicationId of new Set(items.map((item) => item.medicationId)))
    for (const batch of prepareEligibleBatches(here, medicationId, shelf.now))
      offered.set(batch.id, { medicationId, left: batch.stock });

  for (const { item, lots } of delivered)
    for (const { batchId, quantity } of lots) {
      const lot = offered.get(batchId);
      if (lot?.medicationId !== item.medicationId)
        throw conflict(
          'LOT_NOT_AVAILABLE',
          'The warehouse does not offer this lot for this item',
        );
      if (quantity > lot.left)
        throw conflict('INSUFFICIENT_STOCK', 'Insufficient stock');
      lot.left -= quantity;
    }

  // An article may take what these items hold reserved plus what nobody holds.
  for (const [medicationId, stock] of shelf.stock) {
    const ofArticle = delivered.filter(
      ({ item }) => item.medicationId === medicationId,
    );
    const own = sum(ofArticle.map(({ item }) => item.reservedQuantity));
    const quantity = sum(ofArticle.map((entry) => entry.quantity));
    if (
      quantity > 0 &&
      stock.reserved > own &&
      quantity > own + freeStock(stock)
    )
      throw conflict(
        'STOCK_RESERVED',
        'Stock is reserved for other prescriptions',
      );
  }

  return {
    lines: delivered.flatMap(({ item, lots }) =>
      lots.map((lot) => ({ itemId: item.id, ...lot })),
    ),
    shortages: delivered.flatMap(({ item, reason }) =>
      reason ? [{ itemId: item.id, reason }] : [],
    ),
    reservations: delivered.flatMap((entry) => {
      const reservedQuantity = reservationAfter(entry, shelf);
      return reservedQuantity === null
        ? []
        : [{ itemId: entry.item.id, reservedQuantity }];
    }),
    complete: delivered.every(
      ({ item, quantity }) => quantity === item.pending,
    ),
  };
}
