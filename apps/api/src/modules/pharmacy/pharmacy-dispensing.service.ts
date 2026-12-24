import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PrescriptionStatus } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { patientPassive } from '../../patients/patient-write-lock';
import { PrismaService } from '../../prisma/prisma.service';
import { allocateStock, type StockAllocation } from './allocate-stock';
import { calculateDispensingBalance } from './dispensing-balance';
import { prepareEligibleBatches } from './prepare-eligible-batches';
import { freeStock, lockMedicationStock } from './reserved-stock';

const allocationSelection = {
  batchId: true,
  quantity: true,
  prescriptionItemId: true,
  batch: { select: { medicationId: true } },
  dispensing: { select: { prescriptionId: true } },
} as const;

export interface DispenseItemRequest {
  readonly prescriptionId: string;
  readonly itemId: string;
  readonly quantity: number;
  readonly eventId: string;
  /** The account that delivers; the seed has none. */
  readonly dispensedById?: string;
}

export interface DispensingResult {
  readonly eventId: string;
  readonly allocations: readonly StockAllocation[];
}

@Injectable()
export class PharmacyDispensingService {
  constructor(private readonly prisma: PrismaService) {}

  async dispenseItem(request: DispenseItemRequest): Promise<DispensingResult> {
    for (const id of [request.prescriptionId, request.itemId]) {
      if (typeof id !== 'string' || !id.trim()) {
        throw new TypeError(
          'Prescription and item IDs must be nonblank strings',
        );
      }
    }
    if (
      typeof request.eventId !== 'string' ||
      !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(
        request.eventId,
      )
    ) {
      throw new TypeError('Event ID must be a UUID');
    }
    calculateDispensingBalance(request.quantity, []);

    return this.prisma.$transaction(
      async (tx) => {
        // The patient row is read under a share lock in the same statement, so
        // its status is atomic with the delivery: a passivation waits for it,
        // or is seen by it (docs/patient-status.md).
        const locked = await tx.$queryRaw<
          Array<{ id: string; patientStatus: string }>
        >`
          SELECT "pr"."id", "p"."status"::text AS "patientStatus"
          FROM "Prescription" "pr" JOIN "Patient" "p" ON "p"."id" = "pr"."patientId"
          WHERE "pr"."id" = ${request.prescriptionId}
          FOR UPDATE OF "pr" FOR SHARE OF "p"
        `;
        if (!locked.length)
          throw new NotFoundException(
            apiError(
              ApiErrorCode.PRESCRIPTION_NOT_FOUND,
              'Prescription not found',
            ),
          );
        const patientPassiveNow = locked[0].patientStatus === 'PASSIVE';
        const prescription = await tx.prescription.findUniqueOrThrow({
          where: { id: request.prescriptionId },
          include: { items: true },
        });
        const items = new Map(
          prescription.items.map((item) => [item.id, item]),
        );
        const item = items.get(request.itemId);
        if (!item)
          throw new NotFoundException(
            apiError(
              ApiErrorCode.PRESCRIPTION_ITEM_NOT_FOUND,
              'Item does not belong to prescription',
            ),
          );
        const replay = await tx.prescriptionDispensing.findUnique({
          where: { id: request.eventId },
          include: { allocations: { select: allocationSelection } },
        });
        if (replay && replay.prescriptionId !== prescription.id) {
          throw new ConflictException(
            apiError(
              ApiErrorCode.DISPENSING_EVENT_MISMATCH,
              'Event ID belongs to another prescription',
            ),
          );
        }
        // Include incoming foreign events too: FKs alone do not prove ownership.
        const history = await tx.prescriptionDispensingAllocation.findMany({
          where: {
            OR: [
              { dispensing: { prescriptionId: prescription.id } },
              { prescriptionItem: { prescriptionId: prescription.id } },
            ],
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
        const balances = new Map(
          prescription.items.map((entry) => [
            entry.id,
            calculateDispensingBalance(
              entry.quantity,
              history
                .filter(
                  (allocation) => allocation.prescriptionItemId === entry.id,
                )
                .map((allocation) => allocation.quantity),
            ),
          ]),
        );
        if (replay) {
          if (
            replay.allocations.some(
              (allocation) =>
                allocation.prescriptionItemId !== item.id ||
                allocation.dispensing.prescriptionId !== prescription.id ||
                allocation.batch.medicationId !== item.medicationId,
            ) ||
            calculateDispensingBalance(
              request.quantity,
              replay.allocations.map((allocation) => allocation.quantity),
            ).pending !== 0
          ) {
            throw new ConflictException(
              apiError(
                ApiErrorCode.DISPENSING_EVENT_MISMATCH,
                'Event ID does not match requested delivery',
              ),
            );
          }
          return {
            eventId: replay.id,
            allocations: replay.allocations.map(({ batchId, quantity }) => ({
              batchId,
              quantity,
            })),
          };
        }
        // A replay above writes nothing, so it is answered even then.
        if (patientPassiveNow) throw patientPassive();
        if (prescription.status !== PrescriptionStatus.ISSUED) {
          throw new ConflictException(
            apiError(
              ApiErrorCode.PRESCRIPTION_NOT_ISSUED,
              'Prescription does not admit new deliveries',
            ),
          );
        }
        if (request.quantity > balances.get(item.id)!.pending) {
          throw new ConflictException(
            apiError(
              ApiErrorCode.DISPENSING_EXCEEDS_PENDING,
              'Requested quantity exceeds pending quantity',
            ),
          );
        }
        // Shared medication stock is serialized across different prescriptions.
        const { batches, stock, now } = await lockMedicationStock(tx, [
          item.medicationId,
        ]);
        // An item may take what it holds reserved plus what nobody holds. After
        // an expiry more can be reserved than exists: first come, first served.
        // With nothing held by others, a shortage is plain lack of stock.
        const medicationStock = stock.get(item.medicationId)!;
        if (
          medicationStock.reserved > item.reservedQuantity &&
          request.quantity > item.reservedQuantity + freeStock(medicationStock)
        ) {
          throw new ConflictException(
            apiError(
              ApiErrorCode.STOCK_RESERVED,
              'Stock is reserved for other prescriptions',
            ),
          );
        }
        if (request.quantity > medicationStock.eligible) {
          throw new ConflictException(
            apiError(ApiErrorCode.INSUFFICIENT_STOCK, 'Insufficient stock'),
          );
        }
        const allocations = allocateStock(
          prepareEligibleBatches(batches, item.medicationId, now),
          request.quantity,
        );
        if (item.reservedQuantity > 0) {
          await tx.prescriptionItem.update({
            where: { id: item.id },
            data: {
              reservedQuantity: Math.max(
                0,
                item.reservedQuantity - request.quantity,
              ),
            },
          });
        }
        for (const allocation of allocations) {
          const updated = await tx.batch.updateMany({
            where: {
              id: allocation.batchId,
              stock: { gte: allocation.quantity },
            },
            data: { stock: { decrement: allocation.quantity } },
          });
          if (updated.count !== 1)
            throw new ConflictException(
              apiError(ApiErrorCode.DISPENSING_FAILED, 'Stock changed'),
            );
        }
        // A global event-ID collision throws and rolls back; never blindly retry.
        await tx.prescriptionDispensing.create({
          data: {
            id: request.eventId,
            prescriptionId: prescription.id,
            dispensedById: request.dispensedById,
            allocations: {
              create: allocations.map((allocation) => ({
                ...allocation,
                prescriptionItemId: item.id,
              })),
            },
          },
        });
        const complete = prescription.items.every(
          (entry) =>
            balances.get(entry.id)!.pending ===
            (entry.id === item.id ? request.quantity : 0),
        );
        await tx.prescription.update({
          where: { id: prescription.id },
          data: {
            status: complete
              ? PrescriptionStatus.DISPENSED
              : PrescriptionStatus.ISSUED,
          },
        });
        if (complete) {
          await tx.prescriptionDispensedOutbox.create({
            data: { id: request.eventId, prescriptionId: prescription.id },
          });
        }
        return { eventId: request.eventId, allocations };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }
}
