import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { InstitutionalCalendarController } from './institutional-calendar.controller';
import { InstitutionalCalendarService } from './institutional-calendar.service';

@Module({
  imports: [PrismaModule],
  controllers: [InstitutionalCalendarController],
  providers: [InstitutionalCalendarService],
})
export class InstitutionalCalendarModule {}
