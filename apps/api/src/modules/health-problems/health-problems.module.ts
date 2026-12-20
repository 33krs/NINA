import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { HealthProblemsService } from './health-problems.service';
import { PatientHealthProblemsController } from './patient-health-problems.controller';

@Module({
  imports: [PrismaModule],
  controllers: [PatientHealthProblemsController],
  providers: [HealthProblemsService],
})
export class HealthProblemsModule {}
