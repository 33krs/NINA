import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { HealthProblemsService } from './health-problems.service';

/** The risk G0-G3 of a patient, derived from its active problems (docs/health-problems.md). */
@Controller('patients/:patientId/risk')
@Roles(...CLINICAL_ROLES)
export class PatientRiskController {
  constructor(private readonly problems: HealthProblemsService) {}

  @Get()
  read(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.problems.riskOf(patientId);
  }
}
