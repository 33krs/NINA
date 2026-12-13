import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { PageQueryDto } from '../../common/page-query';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { AppointmentsService } from './appointments.service';

@Controller('patients/:patientId/appointments')
@Roles(...CLINICAL_ROLES)
export class PatientAppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Get()
  list(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Query() { page }: PageQueryDto,
  ) {
    return this.appointments.listForPatient(patientId, page);
  }
}
