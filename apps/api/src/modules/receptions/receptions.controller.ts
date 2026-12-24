import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { PageQueryDto } from '../../common/page-query';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import { CLINICAL_ROLES, CurrentAccount, Roles } from '../auth/access-boundary';
import { CreateReceptionDto } from './create-reception.dto';
import { ReceptionsService } from './receptions.service';

@Controller('receptions')
@Roles(...CLINICAL_ROLES)
export class ReceptionsController {
  constructor(private readonly receptions: ReceptionsService) {}

  @Post()
  receive(
    @Body() dto: CreateReceptionDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.receptions.receive(dto, session.account.id);
  }

  @Get()
  list(@Query() { page }: PageQueryDto) {
    return this.receptions.list(page);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.receptions.get(id);
  }
}
