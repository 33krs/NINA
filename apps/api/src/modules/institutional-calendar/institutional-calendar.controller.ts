import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import { CLINICAL_ROLES, CurrentAccount, Roles } from '../auth/access-boundary';
import { BlockDayDto, ReadCalendarDto } from './calendar.dto';
import { InstitutionalCalendarService } from './institutional-calendar.service';

@Controller('institutional-calendar')
export class InstitutionalCalendarController {
  constructor(private readonly calendar: InstitutionalCalendarService) {}

  @Get()
  @Roles(...CLINICAL_ROLES)
  read(@Query() query: ReadCalendarDto) {
    return this.calendar.read(query);
  }

  @Post('blocks')
  @Roles('ADMIN', 'INSTRUCTOR')
  block(
    @Body() dto: BlockDayDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.calendar.block(dto, session.account.id);
  }

  @Post('blocks/:id/removal')
  @HttpCode(200)
  @Roles('ADMIN', 'INSTRUCTOR')
  unblock(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.calendar.unblock(id, session.account.id);
  }
}
