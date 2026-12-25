import { Module } from '@nestjs/common';
import { env } from 'node:process';
import { PrismaModule } from '../../prisma/prisma.module';
import { LockedPharmacyDispensingService } from '../pharmacy/locked-pharmacy-dispensing.service';
import { PharmacyDispatchService } from '../pharmacy/pharmacy-dispatch.service';
import { PharmacyDispensingService } from '../pharmacy/pharmacy-dispensing.service';
import {
  createPharmacyRedis,
  PHARMACY_REDIS,
  PharmacyLockService,
} from '../pharmacy/pharmacy-lock.service';
import { PatientDispensingService } from './patient-dispensing.service';
import {
  MedicationsController,
  PatientPrescriptionsController,
  PrescriptionsController,
} from './prescriptions.controller';
import { PrescriptionsService } from './prescriptions.service';

@Module({
  imports: [PrismaModule],
  controllers: [
    MedicationsController,
    PatientPrescriptionsController,
    PrescriptionsController,
  ],
  providers: [
    PrescriptionsService,
    PatientDispensingService,
    LockedPharmacyDispensingService,
    PharmacyDispensingService,
    PharmacyDispatchService,
    PharmacyLockService,
    {
      provide: PHARMACY_REDIS,
      useFactory: () =>
        createPharmacyRedis(env.REDIS_URL ?? 'redis://127.0.0.1:6379'),
    },
  ],
})
export class PrescriptionsModule {}
