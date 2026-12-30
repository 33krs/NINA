import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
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
import {
  CLINICAL_ROLES,
  CurrentAccount,
  Roles,
} from '../modules/auth/access-boundary';
import type { VerifiedAccessSession } from '../modules/auth/access-credential.service';

@Controller('patients')
export class PatientsController {
  constructor(private readonly patientsService: PatientsService) {}

  @Post()
  @Roles(...CLINICAL_ROLES)
  create(
    @Body() input: CreatePatientDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.patientsService.create(input, session.account.id);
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

  // A patient is never deleted: it is made passive (docs/patient-status.md).
  @Post(':id/passivate')
  @Roles(...CLINICAL_ROLES)
  @HttpCode(200)
  passivate(@Param('id', ParseUUIDPipe) id: string) {
    return this.patientsService.passivate(id);
  }

  @Post(':id/reactivate')
  @Roles(...CLINICAL_ROLES)
  @HttpCode(200)
  reactivate(@Param('id', ParseUUIDPipe) id: string) {
    return this.patientsService.reactivate(id);
  }

  // No roles: deleting simulated patients is undecided (D7), so it stays denied.
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.patientsService.remove(id);
  }
}
