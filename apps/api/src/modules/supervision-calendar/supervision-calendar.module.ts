import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { PatientSupervisionCalendarController } from './patient-supervision-calendar.controller';
import { SupervisionCalendarService } from './supervision-calendar.service';

@Module({
  imports: [PrismaModule],
  controllers: [PatientSupervisionCalendarController],
  providers: [SupervisionCalendarService],
})
export class SupervisionCalendarModule {}
