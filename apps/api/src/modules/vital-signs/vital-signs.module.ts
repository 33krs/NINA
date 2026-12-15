import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { PatientVitalSignsController } from './patient-vital-signs.controller';
import { VitalSignsService } from './vital-signs.service';

@Module({
  imports: [PrismaModule],
  controllers: [PatientVitalSignsController],
  providers: [VitalSignsService],
})
export class VitalSignsModule {}
