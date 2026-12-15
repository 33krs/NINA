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
import { CreateVitalSignsDto } from './create-vital-signs.dto';
import { VitalSignsService } from './vital-signs.service';

@Controller('patients/:patientId/vital-signs')
@Roles(...CLINICAL_ROLES)
export class PatientVitalSignsController {
  constructor(private readonly vitalSigns: VitalSignsService) {}

  @Get()
  list(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Query() { page }: PageQueryDto,
  ) {
    return this.vitalSigns.listForPatient(patientId, page);
  }

  @Post()
  record(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: CreateVitalSignsDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.vitalSigns.record(patientId, dto, session.account.id);
  }
}
