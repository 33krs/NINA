import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { calculateDispensingBalance } from './dispensing-balance';

/**
 * The deliveries that stand. An undone one keeps its rows, so whatever counts
 * what was delivered filters by this.
 */
export const LIVE_DISPENSING = { reversal: null } as const;

const allocationSelection = {
  batchId: true,
  quantity: true,
  prescriptionItemId: true,
  batch: { select: { medicationId: true } },
  dispensing: { select: { prescriptionId: true } },
} as const;

/**
 * Locks the prescription until the transaction ends and answers whether its
 * patient is passive. The patient row is read under a share lock in the same
 * statement, so its status is atomic with the delivery: a passivation waits for
 * it, or is seen by it (docs/patient-status.md).
 */
export async function lockPrescription(
  tx: Prisma.TransactionClient,
  prescriptionId: string,
) {
  const locked = await tx.$queryRaw<
    Array<{ id: string; patientStatus: string }>
  >`
    SELECT "pr"."id", "p"."status"::text AS "patientStatus"
    FROM "Prescription" "pr" JOIN "Patient" "p" ON "p"."id" = "pr"."patientId"
    WHERE "pr"."id" = ${prescriptionId}
    FOR UPDATE OF "pr" FOR SHARE OF "p"
  `;
  if (!locked.length)
    throw new NotFoundException(
      apiError(ApiErrorCode.PRESCRIPTION_NOT_FOUND, 'Prescription not found'),
    );
  return locked[0].patientStatus === 'PASSIVE';
}

/**
 * What was delivered and is pending of each item, refusing a history that does
 * not add up. The caller holds `lockPrescription`.
 */
export async function readBalances(
  tx: Prisma.TransactionClient,
  prescription: {
    id: string;
    items: readonly { id: string; medicationId: string; quantity: number }[];
  },
) {
  const items = new Map(prescription.items.map((item) => [item.id, item]));
  // Include incoming foreign events too: FKs alone do not prove ownership.
  const history = await tx.prescriptionDispensingAllocation.findMany({
    where: {
      OR: [
        { dispensing: { prescriptionId: prescription.id } },
        { prescriptionItem: { prescriptionId: prescription.id } },
      ],
      dispensing: LIVE_DISPENSING,
    },
    select: allocationSelection,
  });
  for (const allocation of history) {
    const owner = items.get(allocation.prescriptionItemId);
    if (
      allocation.dispensing.prescriptionId !== prescription.id ||
      !owner ||
      owner.medicationId !== allocation.batch.medicationId
    ) {
      throw new ConflictException(
        apiError(
          ApiErrorCode.DISPENSING_FAILED,
          'Inconsistent dispensing history',
        ),
      );
    }
  }
  return new Map(
    prescription.items.map((item) => [
      item.id,
      calculateDispensingBalance(
        item.quantity,
        history
          .filter((allocation) => allocation.prescriptionItemId === item.id)
          .map((allocation) => allocation.quantity),
      ),
    ]),
  );
}
