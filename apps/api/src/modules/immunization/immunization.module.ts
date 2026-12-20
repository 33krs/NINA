import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ImmunizationService } from './immunization.service';
import { PatientImmunizationsController } from './patient-immunizations.controller';
import { PatientVaccinationScheduleController } from './patient-vaccination-schedule.controller';
import { SimulatedImmunizationModule } from './simulated-immunization.module';

@Module({
  imports: [PrismaModule, SimulatedImmunizationModule],
  controllers: [
    PatientImmunizationsController,
    PatientVaccinationScheduleController,
  ],
  providers: [ImmunizationService],
})
export class ImmunizationModule {}
