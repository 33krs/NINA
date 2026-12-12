import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CreatePatientDto } from './dto/create-patient.dto';
import { ListPatientsQueryDto } from './dto/list-patients-query.dto';
import { UpdatePatientDto } from './dto/update-patient.dto';
import { PatientsService } from './patients.service';
import { CLINICAL_ROLES, Roles } from '../modules/auth/access-boundary';

@Controller('patients')
export class PatientsController {
  constructor(private readonly patientsService: PatientsService) {}

  @Post()
  @Roles(...CLINICAL_ROLES)
  create(@Body() input: CreatePatientDto) {
    return this.patientsService.create(input);
  }

  @Get()
  @Roles(...CLINICAL_ROLES)
  findAll(@Query() query: ListPatientsQueryDto) {
    return this.patientsService.findAll(query);
  }

  @Get(':id')
  @Roles(...CLINICAL_ROLES)
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.patientsService.findOne(id);
  }

  @Patch(':id')
  @Roles(...CLINICAL_ROLES)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: UpdatePatientDto,
  ) {
    return this.patientsService.update(id, input);
  }

  // No roles: deleting simulated patients is undecided (D7), so it stays denied.
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.patientsService.remove(id);
  }
}
