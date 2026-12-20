import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { HealthProblemsService } from './health-problems.service';

/** The GES guarantees of the active problems of a patient (docs/health-problems.md, "GES"). */
@Controller('patients/:patientId/ges')
@Roles(...CLINICAL_ROLES)
export class PatientGesController {
  constructor(private readonly problems: HealthProblemsService) {}

  @Get()
  read(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.problems.guaranteesOf(patientId);
  }
}
