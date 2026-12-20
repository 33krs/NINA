import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { DiagnosesController } from './diagnoses.controller';
import { EncountersController } from './encounters.controller';
import { PatientEncountersController } from './patient-encounters.controller';
import { EncountersService } from './encounters.service';

@Module({
  imports: [PrismaModule],
  controllers: [
    EncountersController,
    PatientEncountersController,
    DiagnosesController,
  ],
  providers: [EncountersService],
})
export class EncountersModule {}
