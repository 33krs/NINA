import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { addDays, chileDayStart, chileHour } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import { namedDiagnosis } from '../encounters/diagnosis-catalog';
import { prescriptionState } from '../prescriptions/prescription-state';
import { recordedChanges } from '../stock/recorded-changes';
import type {
  BalanceReportDto,
  MovementsReportDto,
  ReportPeriodDto,
} from './report-query.dto';
import { stockBalance } from './stock-balance';

/** A report is read whole, so its period is bounded: a leap year. */
const MOST_DAYS = 366;

/**
 * The balance reads what changed since its period began, up to today, which can
 * take longer than the few seconds a transaction is given.
 */
const BALANCE_TIMEOUT_MS = 30_000;

const ARTICLE = {
  select: { id: true, code: true, name: true, kind: true },
} satisfies Prisma.MedicationDefaultArgs;

/** The instants of those days of Chile. */
function period({ from, to }: ReportPeriodDto) {
  const last = addDays(new Date(`${from}T00:00:00.000Z`), MOST_DAYS - 1);
  if (to < from || to > last) {
    const message = `to must be a day from ${from} to ${last}`;
    throw new BadRequestException({
      message: [message],
      details: [{ field: 'to', message }],
    });
  }
  return { gte: chileDayStart(from), lt: chileDayStart(to, 1) };
}

/** Who a prescription is for, as a report names them. */
const PATIENT = {
  select: {
    identificationType: true,
    rut: true,
    firstName: true,
    lastName: true,
  },
} satisfies Prisma.PatientDefaultArgs;

/** What tells a lot apart; a transfer keeps it in another warehouse. */
const LOT = {
  select: { medicationId: true, lotNumber: true, expirationDate: true },
} satisfies Prisma.BatchDefaultArgs;

const lotKey = (lot: Prisma.BatchGetPayload<typeof LOT>) =>
  `${lot.medicationId} ${lot.lotNumber} ${lot.expirationDate.toISOString()}`;

const byArticle = (
  a: { medication: { name: string; code: string } },
  b: { medication: { name: string; code: string } },
) =>
  a.medication.name.localeCompare(b.medication.name, 'es') ||
  a.medication.code.localeCompare(b.medication.code);

/**
 * What the pharmacy reports need and no other list answers whole
 * (docs/pharmacy-inventory.md); all of them only read.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /** What each article had delivered from prescriptions. */
  async dispatched(query: ReportPeriodDto) {
    const allocations =
      await this.prisma.prescriptionDispensingAllocation.findMany({
        where: { dispensing: { dispensedAt: period(query) } },
        select: {
          quantity: true,
          dispensing: { select: { prescriptionId: true } },
          batch: { select: { medication: ARTICLE } },
        },
      });
    const articles = new Map<
      string,
      {
        medication: (typeof allocations)[number]['batch']['medication'];
        quantity: number;
        prescriptions: Set<string>;
      }
    >();
    for (const { quantity, dispensing, batch } of allocations) {
      const { medication } = batch;
      const row = articles.get(medication.id) ?? {
        medication,
        quantity: 0,
        prescriptions: new Set<string>(),
      };
      row.quantity += quantity;
      row.prescriptions.add(dispensing.prescriptionId);
      articles.set(medication.id, row);
    }
    return [...articles.values()]
      .map(({ prescriptions, ...row }) => ({
        ...row,
        prescriptions: prescriptions.size,
      }))
      .sort(byArticle);
  }

  /** Every line of the movements, by type and then as they were recorded. */
  async movements({ type, ...days }: MovementsReportDto) {
    const movements = await this.prisma.stockMovement.findMany({
      where: { type, createdAt: period(days) },
      orderBy: [{ type: 'asc' }, { number: 'asc' }],
      select: {
        number: true,
        createdAt: true,
        type: true,
        reason: true,
        origin: { select: { name: true } },
        destination: { select: { name: true } },
        destinationName: true,
        annulment: { select: { createdAt: true } },
        lines: {
          select: {
            id: true,
            quantity: true,
            batch: {
              select: {
                lotNumber: true,
                expirationDate: true,
                medication: ARTICLE,
              },
            },
          },
        },
      },
    });
    return movements.flatMap(
      ({ lines, origin, destination, destinationName, annulment, ...header }) =>
        lines
          .map(({ id, quantity, batch }) => ({
            id,
            ...header,
            origin: origin.name,
            destination: destination?.name ?? destinationName,
            annulled: annulment !== null,
            medication: batch.medication,
            lotNumber: batch.lotNumber,
            expirationDate: batch.expirationDate.toISOString().slice(0, 10),
            quantity,
          }))
          .sort(
            (a, b) => byArticle(a, b) || a.lotNumber.localeCompare(b.lotNumber),
          ),
    );
  }

  /**
   * What each article held at both ends of the period, physical units, and what
   * entered and left. Every active article, and an inactive one while it has
   * something to say.
   */
  async balance({ warehouseId, ...days }: BalanceReportDto) {
    const { gte, lt } = period(days);
    const { articles, batches, changes } = await this.prisma.$transaction(
      async (tx) => ({
        articles: await tx.medication.findMany({
          select: { ...ARTICLE.select, isActive: true },
        }),
        batches: await tx.batch.findMany({
          where: { warehouseId },
          select: { id: true, medicationId: true, stock: true },
        }),
        changes: await recordedChanges(tx, undefined, gte),
      }),
      {
        // The lots and what changed them, as of one instant.
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: BALANCE_TIMEOUT_MS,
      },
    );
    const articleOf = new Map<string, string>();
    const held = new Map<string, number>();
    for (const { id, medicationId, stock } of batches) {
      articleOf.set(id, medicationId);
      held.set(medicationId, (held.get(medicationId) ?? 0) + stock);
    }
    const changed = new Map<string, { at: Date; quantity: number }[]>();
    for (const change of changes) {
      const medicationId = articleOf.get(change.batchId);
      // Among all warehouses a transfer is neither an entry nor an exit.
      if (!medicationId || (change.betweenLots && !warehouseId)) continue;
      const own = changed.get(medicationId) ?? [];
      own.push(change);
      changed.set(medicationId, own);
    }
    return articles
      .map(({ isActive, ...medication }) => ({
        isActive,
        row: {
          medication,
          ...stockBalance(
            held.get(medication.id) ?? 0,
            changed.get(medication.id) ?? [],
            gte,
            lt,
          ),
        },
      }))
      .filter(
        ({ isActive, row }) =>
          isActive || row.opening || row.entries || row.exits || row.closing,
      )
      .map(({ row }) => row)
      .sort(byArticle);
  }

  /**
   * What was delivered on each prescription and what it is worth: a lot costs
   * the weighted average of its receptions, and units of a lot never received
   * are counted apart.
   */
  async valued(query: ReportPeriodDto) {
    const dispensedAt = period(query);
    const { allocations, received } = await this.prisma.$transaction(
      async (tx) => {
        const allocations = await tx.prescriptionDispensingAllocation.findMany({
          where: { dispensing: { dispensedAt } },
          select: {
            quantity: true,
            batch: LOT,
            dispensing: {
              select: {
                prescription: { select: { number: true, patient: PATIENT } },
              },
            },
          },
        });
        const medicationId = {
          in: [...new Set(allocations.map((row) => row.batch.medicationId))],
        };
        const received = await tx.stockReceptionLine.findMany({
          where: { batch: { medicationId } },
          select: { quantity: true, unitPrice: true, batch: LOT },
        });
        return { allocations, received };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const costs = new Map<string, { units: number; cost: number }>();
    for (const { quantity, unitPrice, batch } of received) {
      const lot = costs.get(lotKey(batch)) ?? { units: 0, cost: 0 };
      lot.units += quantity;
      lot.cost += quantity * unitPrice;
      costs.set(lotKey(batch), lot);
    }
    const rows = new Map<
      number,
      {
        patient: Prisma.PatientGetPayload<typeof PATIENT>;
        units: number;
        cost: number;
        unpricedUnits: number;
      }
    >();
    for (const { quantity, batch, dispensing } of allocations) {
      const { number, patient } = dispensing.prescription;
      const row = rows.get(number) ?? {
        patient,
        units: 0,
        cost: 0,
        unpricedUnits: 0,
      };
      const lot = costs.get(lotKey(batch));
      row.units += quantity;
      if (lot) row.cost += (quantity * lot.cost) / lot.units;
      else row.unpricedUnits += quantity;
      rows.set(number, row);
    }
    return [...rows]
      .sort(([a], [b]) => a - b)
      .map(([number, { patient, units, cost, unpricedUnits }]) => ({
        number,
        patient,
        units,
        // Whole pesos; unknown, not zero, when nothing of it has a price.
        value: unpricedUnits === units ? null : Math.round(cost),
        unpricedUnits,
      }));
  }

  /** The dispatches of each hour of the day, on the Chile clock. */
  async hourly(query: ReportPeriodDto) {
    const dispensings = await this.prisma.prescriptionDispensing.findMany({
      where: { dispensedAt: period(query) },
      select: {
        dispensedAt: true,
        prescriptionId: true,
        allocations: { select: { quantity: true } },
      },
    });
    const hours = new Map<
      number,
      { dispensings: number; prescriptions: Set<string>; units: number }
    >();
    for (const { dispensedAt, prescriptionId, allocations } of dispensings) {
      const hour = chileHour(dispensedAt);
      const row = hours.get(hour) ?? {
        dispensings: 0,
        prescriptions: new Set<string>(),
        units: 0,
      };
      row.dispensings += 1;
      row.prescriptions.add(prescriptionId);
      for (const { quantity } of allocations) row.units += quantity;
      hours.set(hour, row);
    }
    return [...hours]
      .sort(([a], [b]) => a - b)
      .map(([hour, { prescriptions, ...row }]) => ({
        hour,
        dispensings: row.dispensings,
        prescriptions: prescriptions.size,
        units: row.units,
      }));
  }

  /** The prescriptions typed from paper in those days, by number. */
  async paper(query: ReportPeriodDto) {
    const stored = await this.prisma.prescription.findMany({
      where: { paperRegisteredAt: period(query) },
      orderBy: { number: 'asc' },
      select: {
        id: true,
        number: true,
        date: true,
        paperRegisteredAt: true,
        type: true,
        status: true,
        isExternal: true,
        validUntil: true,
        origin: true,
        diagnosisCode: true,
        patient: PATIENT,
        recordedBy: { select: { username: true } },
        encounter: { select: { date: true } },
        items: {
          select: {
            dispensingAllocations: { select: { id: true }, take: 1 },
          },
        },
      },
    });
    const now = new Date();
    return stored.map(
      ({
        status,
        isExternal,
        validUntil,
        diagnosisCode,
        encounter,
        recordedBy,
        items,
        ...prescription
      }) => ({
        ...prescription,
        encounterDate: encounter?.date ?? null,
        diagnosis: namedDiagnosis(diagnosisCode),
        recordedBy: recordedBy?.username ?? null,
        state: prescriptionState(
          { status, isExternal },
          items.some((item) => item.dispensingAllocations.length > 0),
          validUntil?.toISOString().slice(0, 10) ?? null,
          now,
        ),
      }),
    );
  }
}
