import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { SupervisionCalendarService } from './supervision-calendar.service';

/** The health supervision calendar of a patient (docs/supervision-calendar.md). */
@Controller('patients/:patientId/supervision-calendar')
@Roles(...CLINICAL_ROLES)
export class PatientSupervisionCalendarController {
  constructor(private readonly calendars: SupervisionCalendarService) {}

  @Get()
  read(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.calendars.calendarOf(patientId);
  }
}
