import { Body, Controller, Post } from '@nestjs/common';
import { CreateEncounterDto } from './create-encounter.dto';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { EncountersService } from './encounters.service';

@Controller('encounters')
@Roles(...CLINICAL_ROLES)
export class EncountersController {
  constructor(private readonly encounters: EncountersService) {}

  @Post()
  create(@Body() input: CreateEncounterDto) {
    return this.encounters.create(input);
  }
}
