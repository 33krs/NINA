import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { HealthProblemsService } from './health-problems.service';
import { PatientHealthProblemsController } from './patient-health-problems.controller';
import { PatientRiskController } from './patient-risk.controller';

@Module({
  imports: [PrismaModule],
  controllers: [PatientHealthProblemsController, PatientRiskController],
  providers: [HealthProblemsService],
})
export class HealthProblemsModule {}
