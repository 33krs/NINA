import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PrescriptionStatus } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { patientPassive } from '../../patients/patient-write-lock';
import { PrismaService } from '../../prisma/prisma.service';
import { scheduleOf, upcomingUnits } from './delivery-schedule';
import {
  LIVE_DISPENSING,
  lockPrescription,
  readBalances,
} from './dispensing-history';
import { MAX_BATCH_STOCK } from './lots';
import { PharmacyLockService } from './pharmacy-lock.service';
import { dayOf, isExpired } from './prescription-validity';
import { freeStock, lockMedicationStock } from './reserved-stock';

export interface ReversalRequest {
  readonly prescriptionId: string;
  readonly dispensingId: string;
  readonly reason: string;
  readonly reversedById: string;
}

const conflict = (code: keyof typeof ApiErrorCode, message: string) =>
  new ConflictException(apiError(ApiErrorCode[code], message));

/** Undoes a dispatch (docs/pharmacy-inventory.md). */
@Injectable()
export class DispatchReversalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lock: PharmacyLockService,
  ) {}

  reverse(request: ReversalRequest): Promise<void> {
    return this.lock.withPrescriptionLock(request.prescriptionId, () =>
      this.write(request),
    );
  }

  /**
   * Gives the units back to the lots they left, holds them again for the
   * prescription and opens it if it was complete. The dispatch itself stays:
   * only its reversal is written. What was released and the next date stay too,
   * so the same delivery is due again. Locks as a dispatch does.
   */
  private write({
    prescriptionId,
    dispensingId,
    reason,
    reversedById,
  }: ReversalRequest): Promise<void> {
    return this.prisma.$transaction(
      async (tx) => {
        const passive = await lockPrescription(tx, prescriptionId);
        const dispensing = await tx.prescriptionDispensing.findFirst({
          where: { id: dispensingId, prescriptionId },
          include: { allocations: true, reversal: true },
        });
        if (!dispensing)
          throw new NotFoundException(
            apiError(ApiErrorCode.DISPENSING_NOT_FOUND, 'Dispatch not found'),
          );
        if (dispensing.reversal)
          throw conflict(
            'DISPENSING_ALREADY_REVERSED',
            'This dispatch was already undone',
          );
        if (passive) throw patientPassive();
        const prescription = await tx.prescription.findUniqueOrThrow({
          where: { id: prescriptionId },
          include: { items: true },
        });
        const { status } = prescription;
        if (
          status !== PrescriptionStatus.ISSUED &&
          status !== PrescriptionStatus.DISPENSED
        )
          throw conflict(
            'PRESCRIPTION_NOT_ISSUED',
            'The dispatches of an ended prescription cannot be undone',
          );
        // In the order they are listed. No dispatch can be added meanwhile.
        const latest = await tx.prescriptionDispensing.findFirstOrThrow({
          where: { prescriptionId, ...LIVE_DISPENSING },
          orderBy: [{ dispensedAt: 'desc' }, { id: 'desc' }],
          select: { id: true },
        });
        if (latest.id !== dispensingId)
          throw conflict(
            'DISPENSING_NOT_LATEST',
            'Only the latest dispatch can be undone',
          );

        // Its event, unless it already left. It waits for a publication in
        // progress, so before the stock is locked
        // (docs/prescription-dispensed-events.md).
        await tx.prescriptionDispensedOutbox.deleteMany({
          where: { id: dispensingId, publishedAt: null },
        });
        const medicationIds = prescription.items.map(
          (item) => item.medicationId,
        );
        await lockMedicationStock(tx, medicationIds);
        const returned = new Map<string, number>();
        for (const line of dispensing.allocations) {
          const { count } = await tx.batch.updateMany({
            where: {
              id: line.batchId,
              stock: { lte: MAX_BATCH_STOCK - line.quantity },
            },
            data: { stock: { increment: line.quantity } },
          });
          if (count !== 1)
            throw conflict(
              'DISPENSING_STOCK_LIMIT',
              `A batch cannot hold more than ${MAX_BATCH_STOCK} units`,
            );
          const itemId = line.prescriptionItemId;
          returned.set(itemId, (returned.get(itemId) ?? 0) + line.quantity);
        }
        await tx.prescriptionDispensingReversal.create({
          data: { dispensingId, reason, reversedById },
        });

        // Read again with the units back, under the same locks.
        const { stock, now } = await lockMedicationStock(tx, medicationIds);
        const balances = await readBalances(tx, prescription);
        const validUntil = dayOf(prescription.validUntil);
        const nextDay = dayOf(prescription.nextDispatchDate);
        // An expired one holds nothing, and never will.
        if (!isExpired(validUntil, now))
          for (const item of prescription.items) {
            const units = returned.get(item.id);
            if (!units) continue;
            const schedule = scheduleOf(item);
            // What is owed and the delivery still to come, as when dispatching.
            const wanted =
              (schedule.released ?? item.quantity) -
              balances.get(item.id)!.delivered +
              upcomingUnits(schedule, nextDay, validUntil);
            // Units back in a lot that expired meanwhile cannot be held.
            const held = Math.min(
              units,
              Math.max(0, wanted - item.reservedQuantity),
              freeStock(stock.get(item.medicationId)!),
            );
            if (held > 0)
              await tx.prescriptionItem.update({
                where: { id: item.id },
                data: { reservedQuantity: { increment: held } },
              });
          }
        if (status === PrescriptionStatus.DISPENSED)
          await tx.prescription.update({
            where: { id: prescriptionId },
            data: { status: PrescriptionStatus.ISSUED },
          });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }
}
