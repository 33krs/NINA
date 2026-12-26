import type { Prisma } from '@prisma/client';
import type { StockChange } from './article-history';

/**
 * Every record that changed the units of a lot: of one article or, when none is
 * said, of all of them.
 */
export async function recordedChanges(
  tx: Prisma.TransactionClient,
  medicationId?: string,
): Promise<StockChange[]> {
  const where = medicationId ? { batch: { medicationId } } : {};
  const received = await tx.stockReceptionLine.findMany({
    where,
    select: {
      id: true,
      batchId: true,
      quantity: true,
      reception: { select: { id: true, number: true, createdAt: true } },
    },
  });
  const dispatched = await tx.prescriptionDispensingAllocation.findMany({
    where,
    select: {
      id: true,
      batchId: true,
      quantity: true,
      dispensing: {
        select: {
          dispensedAt: true,
          prescription: { select: { id: true, number: true } },
        },
      },
    },
  });
  // A transfer stays within the article, so its destination needs no query.
  const moved = await tx.stockMovementLine.findMany({
    where,
    select: {
      id: true,
      batchId: true,
      destinationBatchId: true,
      quantity: true,
      movement: {
        select: {
          id: true,
          number: true,
          type: true,
          createdAt: true,
          annulment: { select: { createdAt: true } },
        },
      },
    },
  });

  return [
    ...received.map(({ id, batchId, quantity, reception }) => ({
      id,
      kind: 'RECEPTION' as const,
      at: reception.createdAt,
      reference: { id: reception.id, number: reception.number },
      movementType: null,
      batchId,
      quantity,
    })),
    ...dispatched.map(({ id, batchId, quantity, dispensing }) => ({
      id,
      kind: 'DISPATCH' as const,
      at: dispensing.dispensedAt,
      reference: dispensing.prescription,
      movementType: null,
      batchId,
      quantity: -quantity,
    })),
    ...moved.flatMap((line) => {
      const { movement, batchId, destinationBatchId, quantity } = line;
      const { annulment } = movement;
      const reference = { id: movement.id, number: movement.number };
      const change = (
        side: string,
        batch: string,
        units: number,
        annulledAt?: Date,
      ): StockChange => ({
        id: `${line.id}:${side}`,
        kind: annulledAt ? 'ANNULMENT' : 'MOVEMENT',
        at: annulledAt ?? movement.createdAt,
        reference,
        movementType: movement.type,
        batchId: batch,
        quantity: units,
        betweenLots: destinationBatchId !== null,
      });
      const changes = [change('out', batchId, -quantity)];
      if (destinationBatchId)
        changes.push(change('in', destinationBatchId, quantity));
      if (annulment) {
        changes.push(
          change('back', batchId, quantity, annulment.createdAt),
          ...(destinationBatchId
            ? [
                change(
                  'taken',
                  destinationBatchId,
                  -quantity,
                  annulment.createdAt,
                ),
              ]
            : []),
        );
      }
      return changes;
    }),
  ];
}
