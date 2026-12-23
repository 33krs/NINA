import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import {
  MedicationsController,
  PatientPrescriptionsController,
} from './prescriptions.controller';
import { PrescriptionsService } from './prescriptions.service';

@Module({
  imports: [PrismaModule],
  controllers: [MedicationsController, PatientPrescriptionsController],
  providers: [PrescriptionsService],
})
export class PrescriptionsModule {}
