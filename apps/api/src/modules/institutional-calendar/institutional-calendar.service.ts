import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { addDays, chileDay, chileDayStart } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import { dayOf, storedDay } from '../pharmacy/prescription-validity';
import type { BlockDayDto, ReadCalendarDto } from './calendar.dto';
import { lockDayForBlock } from './day-lock';

/** What a screen of a few months needs. */
export const MOST_DAYS = 93;

const BLOCK = {
  id: true,
  day: true,
  type: true,
  reason: true,
  blockedAt: true,
  blockedBy: { select: { id: true, username: true } },
} satisfies Prisma.CalendarBlockSelect;

const toView = (
  block: Prisma.CalendarBlockGetPayload<{ select: typeof BLOCK }>,
) => ({ ...block, day: dayOf(block.day)! });

function refuse(field: string, message: string): never {
  throw new BadRequestException({
    message: [message],
    details: [{ field, message }],
  });
}

const notFound = () =>
  new NotFoundException(
    apiError(
      ApiErrorCode.CALENDAR_BLOCK_NOT_FOUND,
      'No block in force with that id',
    ),
  );

/** The days the institution does not work (docs/institutional-calendar.md). */
@Injectable()
export class InstitutionalCalendarService {
  constructor(private readonly prisma: PrismaService) {}

  /** The blocks in force, and what is already set for each day. */
  async read({ from, to }: ReadCalendarDto) {
    const last = addDays(storedDay(from), MOST_DAYS - 1);
    if (to < from || to > last)
      refuse('to', `to must be a day from ${from} to ${last}`);
    const [first, end] = [storedDay(from), storedDay(to)];
    const today = chileDay(new Date());
    const [blocks, deliveries, appointments] = await Promise.all([
      this.prisma.calendarBlock.findMany({
        where: { removedAt: null, day: { gte: first, lte: end } },
        select: BLOCK,
        orderBy: { day: 'asc' },
      }),
      // Prescriptions with a delivery left to release on that day: today or
      // later, since an overdue one is not coming on its past day.
      this.prisma.$queryRaw<{ day: Date; count: number }[]>`
        SELECT p."nextDispatchDate" AS "day", count(*)::int AS "count"
        FROM "Prescription" p
        JOIN "Patient" patient ON patient."id" = p."patientId"
        WHERE p."nextDispatchDate" BETWEEN ${from}::date AND ${to}::date
          AND p."nextDispatchDate" >= ${today}::date
          AND p."status" = 'ISSUED'
          AND patient."isSimulated"
          AND (p."validUntil" IS NULL OR p."nextDispatchDate" <= p."validUntil")
          AND EXISTS (
            SELECT 1 FROM "PrescriptionItem" item
            WHERE item."prescriptionId" = p."id"
              AND item."releasedQuantity" < item."quantity")
        GROUP BY 1 ORDER BY 1`,
      this.appointmentsByDay(from, to),
    ]);
    return {
      blocks: blocks.map(toView),
      deliveries: deliveries.map(({ day, count }) => ({
        day: dayOf(day)!,
        count,
      })),
      appointments,
    };
  }

  /**
   * The appointments not cancelled of each day on a Chile clock. A real
   * patient's one behaves as absent, as it does in the agenda.
   */
  private async appointmentsByDay(from: string, to: string) {
    const booked = await this.prisma.appointment.findMany({
      where: {
        startTime: { gte: chileDayStart(from), lt: chileDayStart(to, 1) },
        status: { not: 'CANCELLED' },
      },
      select: { patientId: true, startTime: true },
      orderBy: { startTime: 'asc' },
    });
    const simulated = await this.prisma.patient.findMany({
      where: {
        id: { in: [...new Set(booked.map((a) => a.patientId))] },
        isSimulated: true,
      },
      select: { id: true },
    });
    const visible = new Set(simulated.map((patient) => patient.id));
    const counts = new Map<string, number>();
    for (const { patientId, startTime } of booked) {
      if (!visible.has(patientId)) continue;
      const day = chileDay(startTime);
      counts.set(day, (counts.get(day) ?? 0) + 1);
    }
    return [...counts].map(([day, count]) => ({ day, count }));
  }

  /** Dates of dispatch already set and appointments already given stay. */
  async block({ day, type, reason }: BlockDayDto, blockedById: string) {
    if (day < chileDay(new Date()))
      refuse('day', 'day must be today or a later day');
    try {
      return toView(
        await this.prisma.$transaction(async (tx) => {
          await lockDayForBlock(tx, day);
          return tx.calendarBlock.create({
            data: { day: storedDay(day), type, reason, blockedById },
            select: BLOCK,
          });
        }),
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(
          apiError(
            ApiErrorCode.CALENDAR_DAY_BLOCKED,
            'That day is already blocked',
          ),
        );
      throw error;
    }
  }

  async unblock(id: string, removedById: string) {
    const block = await this.prisma.calendarBlock.findFirst({
      where: { id, removedAt: null },
      select: BLOCK,
    });
    if (!block) throw notFound();
    const now = new Date();
    const view = toView(block);
    if (view.day < chileDay(now))
      throw new ConflictException(
        apiError(
          ApiErrorCode.CALENDAR_DAY_PAST,
          'A past day cannot be unblocked',
        ),
      );
    const { count } = await this.prisma.calendarBlock.updateMany({
      where: { id, removedAt: null },
      data: { removedById, removedAt: now },
    });
    if (count === 0) throw notFound();
    return view;
  }
}
