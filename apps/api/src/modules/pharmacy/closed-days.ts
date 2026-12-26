import { CalendarBlockType, type Prisma } from '@prisma/client';
import { dayOf, storedDay } from './prescription-validity';

/** A day the pharmacy does not deliver, and why. */
export interface ClosedDay {
  readonly day: string;
  readonly reason: string;
}

/**
 * The days after `today` the institutional calendar closes to the pharmacy. A
 * block of the agenda alone does not.
 */
export async function closedDays(
  prisma: Pick<Prisma.TransactionClient, 'calendarBlock'>,
  today: string,
): Promise<ClosedDay[]> {
  const blocks = await prisma.calendarBlock.findMany({
    where: {
      removedAt: null,
      type: { not: CalendarBlockType.AGENDA },
      day: { gt: storedDay(today) },
    },
    select: { day: true, reason: true },
    orderBy: { day: 'asc' },
  });
  return blocks.map(({ day, reason }) => ({ day: dayOf(day)!, reason }));
}
