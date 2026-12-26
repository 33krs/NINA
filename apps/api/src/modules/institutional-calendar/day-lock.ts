import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { storedDay } from '../pharmacy/prescription-validity';

// One lock a day: reservations share it, and blocking the day takes it alone,
// so neither one reads the calendar while the other is writing.
const lockKey = (day: string) => `calendar:day:${day}`;

/** Waits for the reservations in flight of a day about to be blocked. */
export async function lockDayForBlock(
  tx: Prisma.TransactionClient,
  day: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${lockKey(day)}, 0))`;
}

/** Refuses a new appointment on a day with a `GENERAL` or `AGENDA` block. */
export async function assertAgendaOpen(
  tx: Prisma.TransactionClient,
  day: string,
): Promise<void> {
  await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock_shared(hashtextextended(${lockKey(day)}, 0))`;
  const block = await tx.calendarBlock.findFirst({
    where: {
      day: storedDay(day),
      removedAt: null,
      type: { in: ['GENERAL', 'AGENDA'] },
    },
    select: { id: true },
  });
  if (block)
    throw new ConflictException(
      apiError(
        ApiErrorCode.APPOINTMENT_DAY_BLOCKED,
        'The agenda is closed on that day',
      ),
    );
}
