import { Injectable, NotFoundException } from '@nestjs/common';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { chileDay } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import { supervisionCalendar } from './supervision-calendar';

@Injectable()
export class SupervisionCalendarService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The health supervision calendar of a simulated patient, computed on every
   * read from the date of birth alone (docs/supervision-calendar.md). Nothing is
   * stored and the read takes no lock, so a passive patient can be read. A real
   * or missing patient is a 404.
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
    return supervisionCalendar(patient, chileDay(now));
  }
}
