import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EncounterStatus,
  MedicationKind,
  PrescriptionStatus,
  PrescriptionType,
  Prisma,
} from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { addDays, chileDay, chileDayStart } from '../../common/calendar-day';
import { paginated } from '../../common/paginated';
import { lockActivePatient } from '../../patients/patient-write-lock';
import { ARTICLE_NAME, compareArticles } from '../../common/article-name';
import { PrismaService } from '../../prisma/prisma.service';
import {
  diagnosisRefViolation,
  namedDiagnosis,
  storedDiagnosis,
  writtenText,
} from '../encounters/diagnosis-catalog';
import { closedDays } from '../pharmacy/closed-days';
import {
  deliveryUnits,
  isPartlyReleased,
  nextDateAfter,
  releasedOn,
  scheduleOf,
  upcomingUnits,
} from '../pharmacy/delivery-schedule';
import {
  hasCalendarDate,
  prepareEligibleBatches,
} from '../pharmacy/prepare-eligible-batches';
import { freeStock, lockMedicationStock } from '../pharmacy/reserved-stock';
import { LIVE_DISPENSING } from '../pharmacy/dispensing-history';
import { dispatchesOf } from '../pharmacy/dispatch-history';
import { dispatchOptions } from '../pharmacy/dispatch-options';
import {
  dayOf,
  defaultValidUntil,
  isSplit,
  isExpired,
  latestValidUntil,
  MAX_VALIDITY_DAYS,
  prescriptionExpired,
  storedDay,
} from '../pharmacy/prescription-validity';
import { prescriptionExternal } from '../pharmacy/external-prescription';
import {
  MAX_ITEM_QUANTITY,
  type CreatePaperPrescriptionDto,
  type CreatePrescriptionDto,
  type PrescriptionContentDto,
  type PrescriptionItemDto,
} from './create-prescription.dto';
import { hasItsInterval, posologyTotal } from './posology';
import type { ListPrescriptionsQueryDto } from './list-prescriptions-query.dto';
import { inState, prescriptionState } from './prescription-state';

export const PRESCRIPTIONS_PAGE_SIZE = 20;

/** How old the date of a prescription typed from paper may be. */
export const MAX_PAPER_AGE_DAYS = 365;

/** What can be prescribed: an active medication. A supply never is. */
const PRESCRIBABLE = {
  isActive: true,
  kind: MedicationKind.MEDICATION,
} satisfies Prisma.MedicationWhereInput;

/** A medication always has an active principle: the database checks it. */
const withPrinciple = <T extends { activePrinciple: string | null }>(
  medication: T,
) => ({ ...medication, activePrinciple: medication.activePrinciple! });

function refuse(field: string, message: string): never {
  throw new BadRequestException({
    message: [message],
    details: [{ field, message }],
  });
}

const encounterNotFound = () =>
  new NotFoundException(
    apiError(ApiErrorCode.ENCOUNTER_NOT_FOUND, 'Encounter not found'),
  );

/** What only the way a prescription was written knows about it. */
type PrescriptionSource = Pick<
  Prisma.PrescriptionUncheckedCreateInput,
  | 'encounterId'
  | 'date'
  | 'diagnosisCode'
  | 'diagnosisText'
  | 'origin'
  | 'paperRegisteredAt'
>;

/** An item as it is stored: with the units it asks for. */
function itemLine({ quantity, posology, ...item }: PrescriptionItemDto) {
  if (posology && !hasItsInterval(posology))
    refuse(
      'items',
      'a posology takes every and everyUnit, except with TIMES, which takes neither',
    );
  // With "vez" the units to hand over may be said; a length of time gives them.
  if (quantity !== undefined && posology && posology.durationUnit !== 'TIMES')
    refuse(
      'items',
      'an item takes a quantity or a posology, and both only with TIMES',
    );
  const units = quantity ?? (posology && posologyTotal(posology));
  if (units === undefined)
    refuse('items', 'each item takes a quantity or a posology');
  if (units > MAX_ITEM_QUANTITY)
    refuse(
      'items',
      `a posology adds up to more than ${MAX_ITEM_QUANTITY} units`,
    );
  return { ...item, posology, quantity: units };
}

const PRESCRIPTION_SELECT = {
  id: true,
  number: true,
  patientId: true,
  encounterId: true,
  recordedById: true,
  date: true,
  status: true,
  isExternal: true,
  renalImpairment: true,
  type: true,
  validUntil: true,
  nextDispatchDate: true,
  paperRegisteredAt: true,
  diagnosisCode: true,
  diagnosisText: true,
  origin: true,
  cancelledAt: true,
  cancelledById: true,
  closedAt: true,
  closedById: true,
  closureReason: true,
  items: {
    select: {
      id: true,
      medicationId: true,
      quantity: true,
      reservedQuantity: true,
      releasedQuantity: true,
      dose: true,
      every: true,
      everyUnit: true,
      duration: true,
      durationUnit: true,
      instructions: true,
      medication: {
        select: { code: true, ...ARTICLE_NAME, renalPrecaution: true },
      },
      dispensingAllocations: {
        where: { dispensing: LIVE_DISPENSING },
        select: { quantity: true },
      },
    },
    // Put in the order of the catalog once read: a database sorts text.
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.PrescriptionSelect;

/** One of the queue, with who it is for. */
const QUEUED_SELECT = {
  ...PRESCRIPTION_SELECT,
  patient: {
    select: {
      id: true,
      identificationType: true,
      rut: true,
      firstName: true,
      lastName: true,
      dateOfBirth: true,
      status: true,
      healthInsurance: true,
      fonasaTier: true,
    },
  },
} satisfies Prisma.PrescriptionSelect;

type StoredPrescription = Prisma.PrescriptionGetPayload<{
  select: typeof PRESCRIPTION_SELECT;
}>;

/**
 * With its state at `now`, and each item with what can be delivered that day
 * and what it lacks reserved. An expired one holds nothing.
 */
function toPrescription<T extends StoredPrescription>(
  { items, diagnosisCode, diagnosisText, isExternal, ...prescription }: T,
  now: Date,
) {
  const validUntil = dayOf(prescription.validUntil);
  const state = prescriptionState(
    { status: prescription.status, isExternal },
    items.some((item) => item.dispensingAllocations.length > 0),
    validUntil,
    now,
  );
  const open = state === 'TO_DISPATCH' || state === 'PARTIAL';
  const today = chileDay(now);
  const nextDay = dayOf(prescription.nextDispatchDate);
  let toCome = false;
  // Stable: two lines of one article stay by id.
  const sorted = [...items].sort((x, y) =>
    compareArticles(x.medication, y.medication),
  );
  const answered = sorted.map(({ dispensingAllocations, ...stored }) => {
    const {
      dose,
      every,
      everyUnit,
      duration,
      durationUnit,
      releasedQuantity,
      ...item
    } = stored;
    const delivered = dispensingAllocations.reduce(
      (total, allocation) => total + allocation.quantity,
      0,
    );
    const schedule = scheduleOf({ ...stored, releasedQuantity });
    const { released } = schedule;
    // What it should hold: what is owed and the delivery still to come.
    const wanted =
      (released ?? item.quantity) -
      delivered +
      upcomingUnits(schedule, nextDay, validUntil);
    toCome ||= isPartlyReleased(schedule);
    return {
      ...item,
      // Null on one prescribed by quantity alone.
      posology: dose
        ? {
            dose: Number(dose),
            every,
            everyUnit,
            duration,
            durationUnit,
          }
        : null,
      reservedQuantity: state === 'EXPIRED' ? 0 : item.reservedQuantity,
      deliveredQuantity: delivered,
      unreservedQuantity: open
        ? Math.max(0, wanted - item.reservedQuantity)
        : 0,
      // Null on one delivered whole.
      deliveryQuantity: schedule.perDelivery,
      dueQuantity: open
        ? (releasedOn(schedule, nextDay, today) ?? item.quantity) - delivered
        : 0,
    };
  });
  return {
    ...prescription,
    external: isExternal,
    // Only one typed from paper says its own.
    diagnosis: namedDiagnosis({ code: diagnosisCode, text: diagnosisText }),
    validUntil,
    // Only while a delivery is still to come.
    nextDispatchDate:
      open &&
      toCome &&
      nextDay !== null &&
      (validUntil === null || nextDay <= validUntil)
        ? nextDay
        : null,
    state,
    items: answered,
  };
}

/**
 * The next date a dispatch made now would set, and the days pharmacy may choose
 * instead, with those it is closed; null when that dispatch leaves no delivery
 * to come.
 */
async function nextDispatchChoice(
  tx: Prisma.TransactionClient,
  stored: StoredPrescription,
  now: Date,
) {
  const today = chileDay(now);
  const validUntil = dayOf(stored.validUntil);
  const from = addDays(storedDay(today), 1);
  const current = dayOf(stored.nextDispatchDate);
  const toCome = stored.items.some((item) => {
    const schedule = scheduleOf(item);
    const released = releasedOn(schedule, current, today);
    return isPartlyReleased({ ...schedule, released });
  });
  if (!toCome || (validUntil !== null && from > validUntil)) return null;
  const closed = await closedDays(tx, today);
  const date = nextDateAfter(
    current,
    today,
    new Set(closed.map(({ day }) => day)),
  );
  return {
    // Null when the calculated day is past the validity.
    date: validUntil === null || date <= validUntil ? date : null,
    from,
    to: validUntil,
    closed: closed.filter(
      ({ day }) => validUntil === null || day <= validUntil,
    ),
  };
}

/** One prescription as the API answers it. */
export async function findPrescription(
  prisma: Pick<Prisma.TransactionClient, 'prescription'>,
  id: string,
) {
  return toPrescription(
    await prisma.prescription.findUniqueOrThrow({
      where: { id },
      select: PRESCRIPTION_SELECT,
    }),
    new Date(),
  );
}

/**
 * The prescriptions of simulated patients, written from an open encounter or
 * typed from paper at pharmacy.
 * Writing one reserves the free stock it can and moves none: dispensing does
 * that (docs/prescriptions.md).
 */
@Injectable()
export class PrescriptionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The medications that can be prescribed: the active ones, never a supply. */
  async catalog() {
    const medications = await this.prisma.medication.findMany({
      where: PRESCRIBABLE,
      select: {
        id: true,
        code: true,
        ...ARTICLE_NAME,
        activePrinciple: true,
        renalPrecaution: true,
      },
    });
    return medications.sort(compareArticles).map(withPrinciple);
  }

  /**
   * The logistic alert: medications without a unit in a batch that has not
   * expired. Computed when asked, so an expiry is seen without any event.
   */
  async depleted() {
    const medications = await this.prisma.medication.findMany({
      where: PRESCRIBABLE,
      select: {
        id: true,
        code: true,
        ...ARTICLE_NAME,
        activePrinciple: true,
        // Only a warehouse that dispenses has stock to prescribe from.
        batches: {
          where: { warehouse: { isActive: true, storageOnly: false } },
          select: {
            id: true,
            medicationId: true,
            expirationDate: true,
            stock: true,
          },
        },
      },
    });
    const now = new Date();
    return medications
      .filter(
        ({ id, batches }) =>
          prepareEligibleBatches(batches.filter(hasCalendarDate), id, now)
            .length === 0,
      )
      .sort(compareArticles)
      .map(({ id, code, name, strength, form, activePrinciple }) =>
        withPrinciple({ id, code, name, strength, form, activePrinciple }),
      );
  }

  async prescribe(
    patientId: string,
    { encounterId, external = false, ...content }: CreatePrescriptionDto,
    recordedById: string,
  ) {
    await this.requireSimulatedPatient(patientId);
    const now = new Date();
    return this.write(
      patientId,
      content,
      { now, writtenAt: now, recordedById, external },
      async (tx) => {
        // FOR SHARE holds the encounter row until this transaction ends, so it
        // cannot become COMPLETED between this check and the insert.
        const [encounter] = await tx.$queryRaw<{ status: EncounterStatus }[]>`
          SELECT "status"::text AS "status" FROM "Encounter"
          WHERE "id" = ${encounterId} AND "patientId" = ${patientId}
          FOR SHARE`;
        if (!encounter) throw encounterNotFound();
        if (encounter.status === EncounterStatus.COMPLETED)
          throw new ConflictException(
            apiError(
              ApiErrorCode.ENCOUNTER_COMPLETED,
              'A completed encounter cannot receive new prescriptions',
            ),
          );
        return { encounterId };
      },
    );
  }

  /** Whether a prescription or an encounter of the patient has it written. */
  private async hasWritten(patientId: string, text: string): Promise<boolean> {
    if (
      await this.prisma.prescription.count({
        where: { patientId, diagnosisText: text },
      })
    )
      return true;
    return (
      (await this.prisma.encounterDiagnosis.count({
        where: { text, encounter: { patientId } },
      })) > 0
    );
  }

  /** One typed from paper, which says its own date, diagnosis and origin. */
  async registerFromPaper(
    patientId: string,
    {
      date,
      diagnosisCode,
      diagnosisText,
      encounterId,
      origin,
      ...content
    }: CreatePaperPrescriptionDto,
    recordedById: string,
  ) {
    await this.requireSimulatedPatient(patientId);
    const now = new Date();
    const today = chileDay(now);
    const written = date ?? today;
    if (
      written > today ||
      written < addDays(storedDay(today), -MAX_PAPER_AGE_DAYS)
    )
      refuse(
        'date',
        `date must be from ${MAX_PAPER_AGE_DAYS} days ago to today`,
      );
    const diagnosis = { code: diagnosisCode, text: diagnosisText };
    const check = (held?: string[]) =>
      diagnosisRefViolation(diagnosis, 'diagnosisCode', 'diagnosisText', held);
    const wrong = check();
    if (wrong) {
      // A copy carries what the patient already has written, which may by now
      // be the name of a code.
      const text = writtenText(diagnosisText ?? '');
      const copied =
        !!text && !check([text]) && (await this.hasWritten(patientId, text));
      if (!copied) refuse(wrong.field, wrong.message);
    }
    if ((encounterId === undefined) === (origin === undefined))
      refuse(
        'origin',
        'a paper prescription names an encounterId or an origin, not both',
      );
    // One of today takes the time it is typed; an earlier one, its day.
    const writtenAt = written === today ? now : chileDayStart(written);
    return this.write(
      patientId,
      content,
      { now, writtenAt, recordedById },
      async (tx) => {
        // Any state: the paper only says where it was written.
        if (
          encounterId !== undefined &&
          !(await tx.encounter.count({
            where: { id: encounterId, patientId },
          }))
        )
          throw encounterNotFound();
        return {
          encounterId,
          origin,
          diagnosisCode: storedDiagnosis(diagnosis).code,
          diagnosisText: storedDiagnosis(diagnosis).text,
          date: writtenAt,
          paperRegisteredAt: now,
        };
      },
    );
  }

  /**
   * The rules every new prescription follows. `source` runs in the transaction,
   * once the patient is locked and before the stock is.
   */
  private async write(
    patientId: string,
    { items, ...chosen }: PrescriptionContentDto,
    {
      now,
      writtenAt,
      recordedById,
      external = false,
    }: {
      now: Date;
      writtenAt: Date;
      recordedById: string;
      /** Bought outside: the stock is neither read nor held. */
      external?: boolean;
    },
    source: (tx: Prisma.TransactionClient) => Promise<PrescriptionSource>,
  ) {
    const type = chosen.type ?? PrescriptionType.MORBIDITY;
    const validUntil = chosen.validUntil ?? defaultValidUntil(type, writtenAt);
    if (validUntil < chileDay(now) || validUntil > latestValidUntil(writtenAt))
      refuse(
        'validUntil',
        chosen.validUntil === undefined
          ? // Only a paper old enough for its type gets here.
            'the validity its type gives from that date already ended: send a validUntil'
          : `validUntil must be from today to ${MAX_VALIDITY_DAYS} days ${writtenAt === now ? 'ahead' : 'after its date'}`,
      );
    const lines = items.map(itemLine);
    // Medications are never deleted, and the foreign key would refuse one that
    // was; this answers an unknown id with a clear 400. An article that is a
    // supply or was deactivated is refused too. A deactivation that lands right
    // after this read is no different from one right after the prescription.
    const known = await this.prisma.medication.findMany({
      where: { id: { in: items.map((item) => item.medicationId) } },
      select: { id: true, kind: true, isActive: true },
    });
    if (known.length !== items.length)
      refuse('items', 'items has a medication that does not exist');
    if (
      known.some(
        ({ kind, isActive }) => !isActive || kind !== PRESCRIBABLE.kind,
      )
    )
      refuse('items', 'items has a medication that cannot be prescribed');

    const stored = await this.prisma.$transaction(
      async (tx) => {
        // First, so a passivation waits for this write or is seen by it.
        await lockActivePatient(tx, patientId);
        const said = await source(tx);
        const stock = external
          ? null
          : (
              await lockMedicationStock(
                tx,
                items.map((item) => item.medicationId),
              )
            ).stock;
        // Depleted is no unexpired unit at all; stock that is only reserved
        // still takes prescriptions.
        if (
          stock &&
          items.some(
            ({ medicationId }) => stock.get(medicationId)!.eligible === 0,
          )
        )
          throw new ConflictException(
            apiError(
              ApiErrorCode.MEDICATION_DEPLETED,
              'A medication of the prescription is out of stock',
            ),
          );
        return tx.prescription.create({
          data: {
            patientId,
            ...said,
            recordedById,
            status: PrescriptionStatus.ISSUED,
            // Left to its default on one pharmacy delivers.
            ...(external ? { isExternal: true } : {}),
            ...(chosen.renalImpairment ? { renalImpairment: true } : {}),
            type,
            validUntil: storedDay(validUntil),
            items: {
              create: lines.map(
                ({ medicationId, quantity, posology, instructions }) => {
                  // A split one releases, and holds, one delivery at a time.
                  // An external one has no deliveries at all.
                  const releasedQuantity =
                    stock && isSplit(type)
                      ? deliveryUnits(posology, quantity)
                      : null;
                  return {
                    medicationId,
                    quantity,
                    // A partial shortage never refuses the prescription.
                    reservedQuantity: stock
                      ? Math.min(
                          releasedQuantity ?? quantity,
                          freeStock(stock.get(medicationId)!),
                        )
                      : 0,
                    // Left empty on an item delivered whole.
                    ...(releasedQuantity === null ? {} : { releasedQuantity }),
                    ...posology,
                    instructions,
                  };
                },
              ),
            },
          },
          select: PRESCRIPTION_SELECT,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    return toPrescription(stored, new Date());
  }

  cancel(patientId: string, prescriptionId: string, actorId: string) {
    return this.end(patientId, prescriptionId, 'cancelled', () => ({
      status: PrescriptionStatus.CANCELLED,
      cancelledAt: new Date(),
      cancelledById: actorId,
    }));
  }

  /** Pharmacy will deliver no more of it, whatever was delivered. */
  close(
    patientId: string,
    prescriptionId: string,
    closureReason: string,
    actorId: string,
  ) {
    return this.end(patientId, prescriptionId, 'closed', () => ({
      status: PrescriptionStatus.CLOSED,
      closedAt: new Date(),
      closedById: actorId,
      closureReason,
    }));
  }

  /** Pharmacy delivers none of it: refused once something was delivered. */
  reject(
    patientId: string,
    prescriptionId: string,
    closureReason: string,
    actorId: string,
  ) {
    return this.end(patientId, prescriptionId, 'rejected', async (tx) => {
      const deliveries = await tx.prescriptionDispensingAllocation.count({
        where: {
          prescriptionItem: { prescriptionId },
          dispensing: LIVE_DISPENSING,
        },
      });
      if (deliveries > 0)
        throw new ConflictException(
          apiError(
            ApiErrorCode.PRESCRIPTION_HAS_DELIVERIES,
            'A prescription with deliveries can only be closed',
          ),
        );
      return {
        status: PrescriptionStatus.REJECTED,
        closedAt: new Date(),
        closedById: actorId,
        closureReason,
      };
    });
  }

  /**
   * Ends an issued prescription that has not expired and frees what its items
   * hold reserved. `change` runs with the prescription locked, and may refuse.
   */
  private async end(
    patientId: string,
    prescriptionId: string,
    /** What the refusal says an ended prescription cannot be. */
    verb: 'cancelled' | 'closed' | 'rejected',
    change: (
      tx: Prisma.TransactionClient,
    ) =>
      | Prisma.PrescriptionUncheckedUpdateInput
      | Promise<Prisma.PrescriptionUncheckedUpdateInput>,
  ) {
    await this.requireSimulatedPatient(patientId);
    const stored = await this.prisma.$transaction(
      async (tx) => {
        await lockActivePatient(tx, patientId);
        // The same row lock as dispensing: one of the two goes first, and the
        // other reads what it left.
        const [locked] = await tx.$queryRaw<
          {
            status: PrescriptionStatus;
            isExternal: boolean;
            validUntil: string | null;
          }[]
        >`
          SELECT "status"::text AS "status", "isExternal",
                 to_char("validUntil", 'YYYY-MM-DD') AS "validUntil"
          FROM "Prescription"
          WHERE "id" = ${prescriptionId} AND "patientId" = ${patientId}
          FOR UPDATE`;
        if (!locked)
          throw new NotFoundException(
            apiError(
              ApiErrorCode.PRESCRIPTION_NOT_FOUND,
              'Prescription not found',
            ),
          );
        if (locked.status !== PrescriptionStatus.ISSUED)
          throw new ConflictException(
            apiError(
              ApiErrorCode.PRESCRIPTION_NOT_ISSUED,
              `Only an issued prescription can be ${verb}`,
            ),
          );
        // Pharmacy has nothing to end on one it never delivers.
        if (verb !== 'cancelled' && locked.isExternal)
          throw prescriptionExternal();
        // "Caducada" is final.
        if (isExpired(locked.validUntil, new Date()))
          throw prescriptionExpired();
        const data = await change(tx);
        const items = await tx.prescriptionItem.findMany({
          where: { prescriptionId },
          select: { medicationId: true },
        });
        // Every writer of reservations takes the batch lock first.
        if (items.length)
          await lockMedicationStock(
            tx,
            items.map((item) => item.medicationId),
          );
        await tx.prescriptionItem.updateMany({
          where: { prescriptionId },
          data: { reservedQuantity: 0 },
        });
        return tx.prescription.update({
          where: { id: prescriptionId },
          data,
          select: PRESCRIPTION_SELECT,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    return toPrescription(stored, new Date());
  }

  /** The queue of pharmacy: every simulated patient's, newest first. */
  async queue({
    page = 1,
    patientId,
    number,
    medicationId,
    state,
    from,
    to,
  }: ListPrescriptionsQueryDto) {
    // One instant for the filter and for the states it answers.
    const now = new Date();
    const where: Prisma.PrescriptionWhereInput = {
      patient: { isSimulated: true },
      // Bought outside: nothing of it is for pharmacy.
      isExternal: false,
      patientId,
      number,
      date: {
        ...(from ? { gte: chileDayStart(from) } : {}),
        ...(to ? { lt: chileDayStart(to, 1) } : {}),
      },
      // Apart from the states, which also look at the items.
      AND: medicationId ? [{ items: { some: { medicationId } } }] : [],
      ...(state?.length ? { OR: state.map((one) => inState(one, now)) } : {}),
    };
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.prescription.findMany({
          where,
          select: QUEUED_SELECT,
          orderBy: [{ date: 'desc' }, { number: 'desc' }],
          skip: (page - 1) * PRESCRIPTIONS_PAGE_SIZE,
          take: PRESCRIPTIONS_PAGE_SIZE,
        }),
        this.prisma.prescription.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(
      items.map((item) => toPrescription(item, now)),
      { total, page, pageSize: PRESCRIPTIONS_PAGE_SIZE },
    );
  }

  /** One of the queue, with its deliveries, as of one instant. */
  get(id: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const stored = await tx.prescription.findFirst({
          where: { id, patient: { isSimulated: true } },
          select: {
            ...QUEUED_SELECT,
            // What is printed of one opened names a foreigner by the document.
            patient: {
              select: {
                ...QUEUED_SELECT.patient.select,
                foreignDocumentNumber: true,
                foreignDocumentCountry: true,
              },
            },
            encounter: {
              select: {
                id: true,
                date: true,
                diagnoses: {
                  where: { isPrincipal: true },
                  select: { code: true, text: true },
                },
              },
            },
          },
        });
        if (!stored)
          throw new NotFoundException(
            apiError(
              ApiErrorCode.PRESCRIPTION_NOT_FOUND,
              'Prescription not found',
            ),
          );
        const { encounter, ...prescription } = stored;
        return {
          ...toPrescription(prescription, new Date()),
          // What a copy of it starts from.
          encounter: encounter
            ? {
                id: encounter.id,
                date: encounter.date,
                diagnosis: namedDiagnosis(encounter.diagnoses[0]),
              }
            : null,
          dispatches: await dispatchesOf(tx, id),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  /**
   * What the dispatch of an issued prescription can take, read without locks:
   * the dispatch itself decides.
   */
  async dispatchOptions(id: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const stored = await tx.prescription.findFirst({
          where: { id, patient: { isSimulated: true } },
          select: PRESCRIPTION_SELECT,
        });
        if (!stored)
          throw new NotFoundException(
            apiError(
              ApiErrorCode.PRESCRIPTION_NOT_FOUND,
              'Prescription not found',
            ),
          );
        if (stored.status !== PrescriptionStatus.ISSUED)
          throw new ConflictException(
            apiError(
              ApiErrorCode.PRESCRIPTION_NOT_ISSUED,
              'Prescription does not admit new deliveries',
            ),
          );
        if (stored.isExternal) throw prescriptionExternal();
        const now = new Date();
        if (isExpired(dayOf(stored.validUntil), now))
          throw prescriptionExpired();
        return {
          ...(await dispatchOptions(tx, toPrescription(stored, now).items)),
          nextDispatch: await nextDispatchChoice(tx, stored, now),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async listForPatient(patientId: string, page = 1) {
    await this.requireSimulatedPatient(patientId);
    const where = { patientId };
    const [items, total] = await this.prisma.$transaction(
      [
        this.prisma.prescription.findMany({
          where,
          select: PRESCRIPTION_SELECT,
          orderBy: [{ date: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * PRESCRIPTIONS_PAGE_SIZE,
          take: PRESCRIPTIONS_PAGE_SIZE,
        }),
        this.prisma.prescription.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const now = new Date();
    return paginated(
      items.map((item) => toPrescription(item, now)),
      { total, page, pageSize: PRESCRIPTIONS_PAGE_SIZE },
    );
  }

  private async requireSimulatedPatient(patientId: string) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { id: true },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
      );
  }
}
