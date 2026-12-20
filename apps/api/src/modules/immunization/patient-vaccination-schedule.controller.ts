import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { ImmunizationService } from './immunization.service';

/** The vaccination calendar of a patient (docs/vaccination-schedule.md). */
@Controller('patients/:patientId/vaccination-schedule')
@Roles(...CLINICAL_ROLES)
export class PatientVaccinationScheduleController {
  constructor(private readonly immunizations: ImmunizationService) {}

  @Get()
  read(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.immunizations.scheduleOf(patientId);
  }
}
