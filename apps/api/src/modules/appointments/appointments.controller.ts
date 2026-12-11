import { Body, Controller, Post } from '@nestjs/common';
import { AppointmentsService } from './appointments.service';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { ReserveAppointmentDto } from './reserve-appointment.dto';

@Controller('appointments')
@Roles(...CLINICAL_ROLES)
export class AppointmentsController {
  constructor(private readonly appointments: AppointmentsService) {}

  @Post()
  reserve(@Body() input: ReserveAppointmentDto) {
    return this.appointments.reserve(input);
  }
}
