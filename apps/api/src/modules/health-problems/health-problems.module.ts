import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { HealthProblemsService } from './health-problems.service';
import { PatientGesController } from './patient-ges.controller';
import { PatientHealthProblemsController } from './patient-health-problems.controller';
import { PatientRiskController } from './patient-risk.controller';

@Module({
  imports: [PrismaModule],
  controllers: [
    PatientHealthProblemsController,
    PatientRiskController,
    PatientGesController,
  ],
  providers: [HealthProblemsService],
})
export class HealthProblemsModule {}
