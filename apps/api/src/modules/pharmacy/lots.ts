import type { Prisma } from '@prisma/client';

/** A batch never holds more than this: far below what an `Int` column takes. */
export const MAX_BATCH_STOCK = 1_000_000_000;

/** One transaction holds this until it ends: others with the key wait. */
export async function advisoryLock(tx: Prisma.TransactionClient, key: string) {
  await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/**
 * Taken by whoever may create a lot of these articles, before reading which
 * lots exist: two of them never create the same one twice. Sorted, so two that
 * name the same articles in another order cannot deadlock.
 */
export async function lockArticles(
  tx: Prisma.TransactionClient,
  medicationIds: readonly string[],
) {
  for (const medicationId of [...medicationIds].sort())
    await advisoryLock(tx, `stock:article:${medicationId}`);
}

/** A batch of a warehouse, as it is identified in it. */
export interface Lot {
  readonly id: string;
  readonly medicationId: string;
  readonly lotNumber: string;
  readonly expirationDate: Date;
  stock: number;
}

/**
 * Adds units to the lot of a warehouse with the same article, number and
 * expiry, or creates it. `lots` has the lots of those articles in the warehouse
 * by id, locked, and is kept up to date; the lowest id wins if one was ever
 * split. Answers the batch, or null when it would hold more than
 * `MAX_BATCH_STOCK`. The caller holds `lockArticles`.
 */
export async function addToLot(
  tx: Prisma.TransactionClient,
  lots: Lot[],
  warehouseId: string,
  { stock: quantity, ...lot }: Omit<Lot, 'id'>,
): Promise<string | null> {
  const match = lots.find(
    (candidate) =>
      candidate.medicationId === lot.medicationId &&
      candidate.lotNumber === lot.lotNumber &&
      candidate.expirationDate.getTime() === lot.expirationDate.getTime(),
  );
  if ((match?.stock ?? 0) + quantity > MAX_BATCH_STOCK) return null;
  if (match) {
    await tx.batch.update({
      where: { id: match.id },
      data: { stock: { increment: quantity } },
    });
    match.stock += quantity;
    return match.id;
  }
  const { id } = await tx.batch.create({
    data: { ...lot, warehouseId, stock: quantity },
    select: { id: true },
  });
  lots.push({ ...lot, id, stock: quantity });
  return id;
}
