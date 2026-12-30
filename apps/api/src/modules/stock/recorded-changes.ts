import type { Prisma } from '@prisma/client';
import type { StockChange } from './article-history';

/**
 * Every record that changed the units of a lot: of one article or, when none is
 * said, of all of them; from the start or, when said, from `since` on.
 */
export async function recordedChanges(
  tx: Prisma.TransactionClient,
  medicationId?: string,
  since?: Date,
): Promise<StockChange[]> {
  const where = medicationId ? { batch: { medicationId } } : {};
  const from = since && { gte: since };
  const received = await tx.stockReceptionLine.findMany({
    where: { ...where, ...(from && { reception: { createdAt: from } }) },
    select: {
      id: true,
      batchId: true,
      quantity: true,
      reception: { select: { id: true, number: true, createdAt: true } },
    },
  });
  const dispatched = await tx.prescriptionDispensingAllocation.findMany({
    // One made earlier still counts when it was undone since.
    where: {
      ...where,
      ...(from && {
        dispensing: {
          OR: [{ dispensedAt: from }, { reversal: { createdAt: from } }],
        },
      }),
    },
    select: {
      id: true,
      batchId: true,
      quantity: true,
      dispensing: {
        select: {
          dispensedAt: true,
          reversal: { select: { createdAt: true } },
          prescription: { select: { id: true, number: true } },
        },
      },
    },
  });
  // A transfer stays within the article, so its destination needs no query.
  const moved = await tx.stockMovementLine.findMany({
    // A movement made earlier still counts when it was annulled since.
    where: {
      ...where,
      ...(from && {
        movement: {
          OR: [{ createdAt: from }, { annulment: { createdAt: from } }],
        },
      }),
    },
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

  const changes: StockChange[] = [
    ...received.map(({ id, batchId, quantity, reception }) => ({
      id,
      kind: 'RECEPTION' as const,
      at: reception.createdAt,
      reference: { id: reception.id, number: reception.number },
      movementType: null,
      batchId,
      quantity,
    })),
    ...dispatched.flatMap(({ id, batchId, quantity, dispensing }) => {
      const { dispensedAt, reversal, prescription } = dispensing;
      const made = { reference: prescription, movementType: null, batchId };
      return [
        {
          ...made,
          id,
          kind: 'DISPATCH' as const,
          at: dispensedAt,
          quantity: -quantity,
        },
        ...(reversal
          ? [
              {
                ...made,
                id: `${id}:back`,
                kind: 'REVERSAL' as const,
                at: reversal.createdAt,
                quantity,
              },
            ]
          : []),
      ];
    }),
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
  // Such a movement, or dispatch, also answers what it moved before.
  return since ? changes.filter((change) => change.at >= since) : changes;
}
