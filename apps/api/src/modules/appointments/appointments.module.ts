import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import {
  AppointmentLockService,
  createAppointmentRedis,
} from './appointment-lock.service';
import { AppointmentsController } from './appointments.controller';
import { AppointmentsService } from './appointments.service';
import { PatientAppointmentsController } from './patient-appointments.controller';
import { WaitlistController } from './waitlist.controller';
import { WaitlistService } from './waitlist.service';

@Module({
  imports: [PrismaModule],
  controllers: [
    AppointmentsController,
    PatientAppointmentsController,
    WaitlistController,
  ],
  providers: [
    AppointmentsService,
    WaitlistService,
    AppointmentLockService,
    {
      provide: 'APPOINTMENT_REDIS',
      useFactory: createAppointmentRedis,
    },
  ],
})
export class AppointmentsModule {}
