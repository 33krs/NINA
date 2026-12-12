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

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: UpdateEncounterDto,
  ) {
    return this.encounters.update(id, input);
  }
}
