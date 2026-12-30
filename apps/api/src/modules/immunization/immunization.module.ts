import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { ImmunizationService } from './immunization.service';
import { PatientImmunizationsController } from './patient-immunizations.controller';
import { PatientVaccineAssignmentsController } from './patient-vaccine-assignments.controller';
import { VaccineAssignmentsService } from './vaccine-assignments.service';
import { VaccinesController } from './vaccines.controller';
import { PatientVaccinationScheduleController } from './patient-vaccination-schedule.controller';
import { SimulatedImmunizationModule } from './simulated-immunization.module';

@Module({
  imports: [PrismaModule, SimulatedImmunizationModule],
  controllers: [
    PatientImmunizationsController,
    PatientVaccinationScheduleController,
    PatientVaccineAssignmentsController,
    VaccinesController,
  ],
  providers: [ImmunizationService, VaccineAssignmentsService],
})
export class ImmunizationModule {}
