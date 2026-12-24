import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import { CLINICAL_ROLES, CurrentAccount, Roles } from '../auth/access-boundary';
import { AnnulMovementDto } from './annul-movement.dto';
import { CreateMovementDto } from './create-movement.dto';
import { ListMovementsQueryDto } from './list-movements-query.dto';
import { MovementsService } from './movements.service';

@Controller('movements')
@Roles(...CLINICAL_ROLES)
export class MovementsController {
  constructor(private readonly movements: MovementsService) {}

  @Post()
  record(
    @Body() dto: CreateMovementDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.movements.record(dto, session.account.id);
  }

  @Get()
  list(@Query() query: ListMovementsQueryDto) {
    return this.movements.list(query);
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.movements.get(id);
  }

  @Post(':id/annulment')
  @Roles('ADMIN', 'INSTRUCTOR')
  annul(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AnnulMovementDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.movements.annul(id, dto, session.account.id);
  }
}
