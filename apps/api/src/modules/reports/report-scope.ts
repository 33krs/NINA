/** What every report is read by: its period and how it names a patient. */

import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { addDays, chileDayStart } from '../../common/calendar-day';
import type { ReportPeriodDto } from './report-query.dto';

/** A report is read whole, so its period is bounded: a leap year. */
const MOST_DAYS = 366;

/** The instants of those days of Chile. */
export function period({ from, to }: ReportPeriodDto) {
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
export const PATIENT = {
  select: {
    identificationType: true,
    rut: true,
    firstName: true,
    lastName: true,
  },
} satisfies Prisma.PatientDefaultArgs;
