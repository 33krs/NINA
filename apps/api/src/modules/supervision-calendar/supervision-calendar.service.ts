import { Injectable, NotFoundException } from '@nestjs/common';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { chileDay, isCalendarDay } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import { SUPERVISION_CONTROL_ID } from '../health-controls/definitions/supervision-control';
import { supervisionCalendar, type DoneControl } from './supervision-calendar';

/** The control and the day of a stored answer, or nothing when it is not a control done on a day. */
function doneControl(answers: unknown): DoneControl[] {
  if (typeof answers !== 'object' || answers === null || Array.isArray(answers))
    return [];
  const { control, performedOn } = answers as Record<string, unknown>;
  return typeof control === 'string' && isCalendarDay(performedOn)
    ? [{ code: control, performedOn }]
    : [];
}

@Injectable()
export class SupervisionCalendarService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The health supervision calendar of a simulated patient, computed on every
   * read from the date of birth and the supervision control records
   * (docs/supervision-calendar.md). Nothing is stored and the read takes no
   * lock, so a passive patient can be read. A real or missing patient is a 404.
   */
  async calendarOf(patientId: string, now = new Date()) {
    const patient = await this.prisma.patient.findUnique({
      where: { id: patientId, isSimulated: true },
      select: { dateOfBirth: true },
    });
    if (!patient)
      throw new NotFoundException(
        apiError(ApiErrorCode.PATIENT_NOT_FOUND, 'Patient not found'),
      );
    const records = await this.prisma.healthControlRecord.findMany({
      where: { patientId, definitionId: SUPERVISION_CONTROL_ID },
      orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
      select: { answers: true },
    });
    return supervisionCalendar(
      patient,
      chileDay(now),
      records.flatMap(({ answers }) => doneControl(answers)),
    );
  }
}
