import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { PatientBackgroundController } from './patient-background.controller';
import { PatientBackgroundService } from './patient-background.service';
import { PatientsController } from './patients.controller';
import { PatientsService } from './patients.service';

@Module({
  imports: [PrismaModule],
  controllers: [PatientsController, PatientBackgroundController],
  providers: [PatientsService, PatientBackgroundService],
})
export class PatientsModule {}
