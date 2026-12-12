import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { EncountersController } from './encounters.controller';
import { PatientEncountersController } from './patient-encounters.controller';
import { EncountersService } from './encounters.service';

@Module({
  imports: [PrismaModule],
  controllers: [EncountersController, PatientEncountersController],
  providers: [EncountersService],
})
export class EncountersModule {}
