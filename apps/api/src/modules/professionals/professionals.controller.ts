import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import {
  CreateProfessionalDto,
  UpdateProfessionalDto,
} from './professionals.dto';
import { ProfessionalsService } from './professionals.service';

@Controller('professionals')
export class ProfessionalsController {
  constructor(private readonly professionals: ProfessionalsService) {}

  @Get()
  @Roles(...CLINICAL_ROLES)
  list() {
    return this.professionals.list();
  }

  @Post()
  @Roles('ADMIN', 'INSTRUCTOR')
  create(@Body() dto: CreateProfessionalDto) {
    return this.professionals.create(dto);
  }

  @Patch(':id')
  @Roles('ADMIN', 'INSTRUCTOR')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProfessionalDto,
  ) {
    return this.professionals.update(id, dto);
  }
}
