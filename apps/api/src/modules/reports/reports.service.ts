import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { addDays, chileDayStart } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import type { MovementsReportDto, ReportPeriodDto } from './report-query.dto';

/** A report is read whole, so its period is bounded: a leap year. */
const MOST_DAYS = 366;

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

const byArticle = (
  a: { medication: { name: string; code: string } },
  b: { medication: { name: string; code: string } },
) =>
  a.medication.name.localeCompare(b.medication.name, 'es') ||
  a.medication.code.localeCompare(b.medication.code);

/**
 * What the pharmacy reports need and no other list answers whole
 * (docs/pharmacy-inventory.md); both only read.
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
}
