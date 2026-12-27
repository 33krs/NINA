import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PrescriptionStatus } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { chileDay } from '../../common/calendar-day';
import { patientPassive } from '../../patients/patient-write-lock';
import { PrismaService } from '../../prisma/prisma.service';
import { closedDays } from './closed-days';
import {
  isPartlyReleased,
  nextDateAfter,
  releasedOn,
  scheduleOf,
  upcomingUnits,
} from './delivery-schedule';
import { planDispatch, type RequestedItem } from './dispatch-plan';
import { lockPrescription, readBalances } from './dispensing-history';
import { dispenses } from './lots';
import { PharmacyLockService } from './pharmacy-lock.service';
import {
  dayOf,
  isExpired,
  prescriptionExpired,
  storedDay,
} from './prescription-validity';
import { prescriptionExternal } from './external-prescription';
import { lockMedicationStock } from './reserved-stock';

export interface DispatchRequest {
  readonly prescriptionId: string;
  readonly eventId: string;
  readonly warehouseId: string;
  readonly items: readonly RequestedItem[];
  readonly recipient?: { rut: string; name: string; relationship: string };
  readonly homeDelivery?: { responsible: string; at: Date };
  /** The patient takes it; left out when nobody says who does. */
  readonly pickedUpByPatient?: true;
  /** A day (YYYY-MM-DD) pharmacy chose for the next delivery. */
  readonly nextDispatchDate?: string;
  /** The account that delivers; the seed has none. */
  readonly dispensedById?: string;
}

type Prescribed = Prisma.PrescriptionGetPayload<{
  include: { items: true };
}>;

type Stored = Prisma.PrescriptionDispensingGetPayload<{
  include: { allocations: true; shortages: true };
}>;

/** What a dispatch asked to write, comparable whatever order it was named in. */
const content = (
  lines: { itemId: string; batchId: string; quantity: number }[],
  shortages: { itemId: string; reason: string }[],
  ...rest: unknown[]
) =>
  JSON.stringify([
    lines.map((l) => `${l.itemId} ${l.batchId} ${l.quantity}`).sort(),
    shortages.map((s) => `${s.itemId} ${s.reason}`).sort(),
    ...rest,
  ]);

/** Whether a stored dispensing is this very request, sent before. */
const isRepeat = (stored: Stored, request: DispatchRequest) =>
  stored.prescriptionId === request.prescriptionId &&
  content(
    stored.allocations.map(({ prescriptionItemId, batchId, quantity }) => ({
      itemId: prescriptionItemId,
      batchId,
      quantity,
    })),
    stored.shortages.map(({ prescriptionItemId, reason }) => ({
      itemId: prescriptionItemId,
      reason,
    })),
    stored.warehouseId,
    stored.recipientRut,
    stored.recipientName,
    stored.recipientRelationship,
    stored.homeDeliveryBy,
    stored.homeDeliveryAt?.getTime() ?? null,
    dayOf(stored.nextDispatchDate),
    stored.pickedUpByPatient,
  ) ===
    content(
      request.items.flatMap((item) =>
        item.lots.map((lot) => ({ itemId: item.itemId, ...lot })),
      ),
      request.items.flatMap(({ itemId, reason }) =>
        reason ? [{ itemId, reason }] : [],
      ),
      request.warehouseId,
      request.recipient?.rut ?? null,
      request.recipient?.name ?? null,
      request.recipient?.relationship ?? null,
      request.homeDelivery?.responsible ?? null,
      request.homeDelivery?.at.getTime() ?? null,
      request.nextDispatchDate ?? null,
      request.pickedUpByPatient ?? null,
    );

/**
 * Each item with what is due today: of one delivered by periods, what was
 * released and not delivered, counting a delivery whose date came.
 */
function scheduledItems(
  { items, nextDispatchDate }: Prescribed,
  balances: Awaited<ReturnType<typeof readBalances>>,
  today: string,
) {
  const nextDay = dayOf(nextDispatchDate);
  return items.map((item) => {
    const { delivered, pending } = balances.get(item.id)!;
    const schedule = scheduleOf(item);
    const released = releasedOn(schedule, nextDay, today);
    return {
      item,
      schedule: { ...schedule, released },
      pending,
      due: released === null ? pending : released - delivered,
    };
  });
}

/**
 * The next date once this dispatch is recorded, null when no delivery is left
 * to come: the one pharmacy chose, else the calculated one.
 */
async function nextDateOf(
  tx: Prisma.TransactionClient,
  prescription: Prescribed,
  toCome: boolean,
  chosen: string | undefined,
  today: string,
) {
  const validUntil = dayOf(prescription.validUntil);
  if (chosen !== undefined) {
    const allowed =
      toCome && chosen > today && (validUntil === null || chosen <= validUntil);
    if (!allowed) {
      const message =
        'nextDispatchDate is a day after today, within the validity of a prescription with a delivery to come';
      throw new BadRequestException({
        message: [message],
        details: [{ field: 'nextDispatchDate', message }],
      });
    }
    return chosen;
  }
  if (!toCome) return null;
  const closed = await closedDays(tx, today);
  return nextDateAfter(
    dayOf(prescription.nextDispatchDate),
    today,
    new Set(closed.map(({ day }) => day)),
  );
}

@Injectable()
export class PharmacyDispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lock: PharmacyLockService,
  ) {}

  dispatch(request: DispatchRequest): Promise<void> {
    return this.lock.withPrescriptionLock(request.prescriptionId, () =>
      this.write(request),
    );
  }

  private write(request: DispatchRequest): Promise<void> {
    return this.prisma.$transaction(
      async (tx) => {
        const passive = await lockPrescription(tx, request.prescriptionId);
        const prescription = await tx.prescription.findUniqueOrThrow({
          where: { id: request.prescriptionId },
          include: { items: true },
        });
        const stored = await tx.prescriptionDispensing.findUnique({
          where: { id: request.eventId },
          include: { allocations: true, shortages: true },
        });
        // A repeat writes nothing, so it is answered whatever came after.
        if (stored) {
          if (!isRepeat(stored, request))
            throw new ConflictException(
              apiError(
                ApiErrorCode.DISPENSING_EVENT_MISMATCH,
                'Event ID does not match requested delivery',
              ),
            );
          return;
        }
        if (passive) throw patientPassive();
        if (prescription.isExternal) throw prescriptionExternal();
        if (prescription.status !== PrescriptionStatus.ISSUED)
          throw new ConflictException(
            apiError(
              ApiErrorCode.PRESCRIPTION_NOT_ISSUED,
              'Prescription does not admit new deliveries',
            ),
          );
        const balances = await readBalances(tx, prescription);
        const { batches, stock, now, warehouses } = await lockMedicationStock(
          tx,
          prescription.items.map((item) => item.medicationId),
          [request.warehouseId],
        );
        // With the instant the reservations were read at: an expired one is
        // not among them.
        if (isExpired(dayOf(prescription.validUntil), now))
          throw prescriptionExpired();
        // Read under its lock: a change of it waits, or is seen here.
        const warehouse = warehouses.get(request.warehouseId);
        if (!warehouse)
          throw new NotFoundException(
            apiError(ApiErrorCode.WAREHOUSE_NOT_FOUND, 'Warehouse not found'),
          );
        if (!dispenses(warehouse))
          throw new ConflictException(
            apiError(
              ApiErrorCode.WAREHOUSE_NOT_DISPENSING,
              'The warehouse does not dispense',
            ),
          );
        const today = chileDay(now);
        const scheduled = scheduledItems(prescription, balances, today);
        const periodic = scheduled.some(
          ({ schedule }) => schedule.released !== null,
        );
        if (periodic && scheduled.every(({ due }) => due === 0))
          throw new ConflictException(
            apiError(
              ApiErrorCode.DISPENSING_NOT_DUE,
              'Nothing is due before the next date',
            ),
          );
        const nextDate = await nextDateOf(
          tx,
          prescription,
          scheduled.some(({ schedule }) => isPartlyReleased(schedule)),
          request.nextDispatchDate,
          today,
        );
        const validUntil = dayOf(prescription.validUntil);
        const plan = planDispatch(
          scheduled.map(({ item, schedule, pending, due }) => ({
            id: item.id,
            medicationId: item.medicationId,
            pending,
            due,
            reservedQuantity: item.reservedQuantity,
            ...(schedule.released === null
              ? {}
              : { upcoming: upcomingUnits(schedule, nextDate, validUntil) }),
          })),
          request.items,
          { warehouseId: request.warehouseId, batches, stock, now },
        );

        for (const { itemId, reservedQuantity } of plan.reservations)
          await tx.prescriptionItem.update({
            where: { id: itemId },
            data: { reservedQuantity },
          });
        for (const { item, schedule } of scheduled)
          if (schedule.released !== (item.releasedQuantity ?? null))
            await tx.prescriptionItem.update({
              where: { id: item.id },
              data: { releasedQuantity: schedule.released },
            });
        if (nextDate !== null)
          await tx.prescription.update({
            where: { id: prescription.id },
            data: { nextDispatchDate: storedDay(nextDate) },
          });
        for (const { batchId, quantity } of plan.lines) {
          const updated = await tx.batch.updateMany({
            where: { id: batchId, stock: { gte: quantity } },
            data: { stock: { decrement: quantity } },
          });
          if (updated.count !== 1)
            throw new ConflictException(
              apiError(ApiErrorCode.DISPENSING_FAILED, 'Stock changed'),
            );
        }
        const { recipient, homeDelivery } = request;
        // A global event-ID collision throws and rolls back; never blindly retry.
        await tx.prescriptionDispensing.create({
          data: {
            id: request.eventId,
            prescriptionId: prescription.id,
            dispensedById: request.dispensedById,
            warehouseId: request.warehouseId,
            recipientRut: recipient?.rut,
            recipientName: recipient?.name,
            recipientRelationship: recipient?.relationship,
            homeDeliveryBy: homeDelivery?.responsible,
            homeDeliveryAt: homeDelivery?.at,
            pickedUpByPatient: request.pickedUpByPatient,
            nextDispatchDate: request.nextDispatchDate
              ? storedDay(request.nextDispatchDate)
              : undefined,
            ...(periodic && {
              previousNextDispatchDate: prescription.nextDispatchDate,
              previousReleased: Object.fromEntries(
                prescription.items.flatMap(({ id, releasedQuantity }) =>
                  releasedQuantity == null ? [] : [[id, releasedQuantity]],
                ),
              ),
            }),
            allocations: {
              create: plan.lines.map(({ itemId, batchId, quantity }) => ({
                prescriptionItemId: itemId,
                batchId,
                quantity,
              })),
            },
            shortages: {
              create: plan.shortages.map(({ itemId, reason }) => ({
                prescriptionItemId: itemId,
                reason,
              })),
            },
          },
        });
        if (!plan.complete) return;
        await tx.prescription.update({
          where: { id: prescription.id },
          data: { status: PrescriptionStatus.DISPENSED },
        });
        await tx.prescriptionDispensedOutbox.create({
          data: { id: request.eventId, prescriptionId: prescription.id },
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
  }
}
