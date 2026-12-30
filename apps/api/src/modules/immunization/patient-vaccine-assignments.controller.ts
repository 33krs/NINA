import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import { CLINICAL_ROLES, CurrentAccount, Roles } from '../auth/access-boundary';
import { AssignVaccineDto } from './assign-vaccine.dto';
import { VaccineAssignmentsService } from './vaccine-assignments.service';

@Controller('patients/:patientId/vaccine-assignments')
@Roles(...CLINICAL_ROLES)
export class PatientVaccineAssignmentsController {
  constructor(private readonly assignments: VaccineAssignmentsService) {}

  @Get()
  list(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.assignments.listForPatient(patientId);
  }

  @Post()
  assign(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: AssignVaccineDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.assignments.assign(patientId, dto, session.account.id);
  }

  @Delete(':assignmentId')
  @HttpCode(204)
  remove(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('assignmentId', ParseUUIDPipe) assignmentId: string,
  ) {
    return this.assignments.remove(patientId, assignmentId);
  }
}
