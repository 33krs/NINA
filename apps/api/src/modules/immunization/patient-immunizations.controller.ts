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
import { CreateImmunizationDto } from './create-immunization.dto';
import { ImmunizationService } from './immunization.service';

@Controller('patients/:patientId/immunizations')
@Roles(...CLINICAL_ROLES)
export class PatientImmunizationsController {
  constructor(private readonly immunizations: ImmunizationService) {}

  @Get()
  list(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Query() { page }: PageQueryDto,
  ) {
    return this.immunizations.listForPatient(patientId, page);
  }

  @Post()
  register(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: CreateImmunizationDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.immunizations.register(patientId, dto, session.account.id);
  }
}
