import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { EncountersService } from './encounters.service';

@Controller('patients/:patientId/encounters')
@Roles(...CLINICAL_ROLES)
export class PatientEncountersController {
  constructor(private readonly encounters: EncountersService) {}

  @Get()
  list(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.encounters.listForPatient(patientId);
  }
}
