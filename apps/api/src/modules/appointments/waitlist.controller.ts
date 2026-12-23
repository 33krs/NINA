import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import { CLINICAL_ROLES, CurrentAccount, Roles } from '../auth/access-boundary';
import { AddWaitlistEntryDto, ListWaitlistQueryDto } from './waitlist.dto';
import { WaitlistService } from './waitlist.service';

@Controller('waitlist')
@Roles(...CLINICAL_ROLES)
export class WaitlistController {
  constructor(private readonly waitlist: WaitlistService) {}

  @Get()
  list(@Query() { professionalId }: ListWaitlistQueryDto) {
    return this.waitlist.list(professionalId);
  }

  @Post()
  add(
    @Body() dto: AddWaitlistEntryDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.waitlist.add(dto, session.account.id);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.waitlist.remove(id);
  }
}
