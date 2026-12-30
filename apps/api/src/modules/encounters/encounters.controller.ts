import {
  Body,
  Controller,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { CreateEncounterDto } from './create-encounter.dto';
import { UpdateEncounterDto } from './update-encounter.dto';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import { CLINICAL_ROLES, CurrentAccount, Roles } from '../auth/access-boundary';
import { EncountersService } from './encounters.service';

@Controller('encounters')
@Roles(...CLINICAL_ROLES)
export class EncountersController {
  constructor(private readonly encounters: EncountersService) {}

  @Post()
  create(
    @Body() input: CreateEncounterDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.encounters.create(input, session.account.id);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: UpdateEncounterDto,
  ) {
    return this.encounters.update(id, input);
  }
}
