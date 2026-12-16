import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { PatientHealthControlsController } from './patient-health-controls.controller';
import { HealthControlsService } from './health-controls.service';

@Module({
  imports: [PrismaModule],
  controllers: [PatientHealthControlsController],
  providers: [HealthControlsService],
})
export class HealthControlsModule {}
