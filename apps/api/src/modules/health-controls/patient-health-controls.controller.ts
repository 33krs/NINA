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
import { CreateHealthControlRecordDto } from './create-health-control-record.dto';
import { HealthControlsService } from './health-controls.service';

@Controller('patients/:patientId/health-controls')
@Roles(...CLINICAL_ROLES)
export class PatientHealthControlsController {
  constructor(private readonly healthControls: HealthControlsService) {}

  @Get('available')
  available(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.healthControls.available(patientId);
  }

  @Get()
  list(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Query() { page }: PageQueryDto,
  ) {
    return this.healthControls.listForPatient(patientId, page);
  }

  @Post()
  record(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: CreateHealthControlRecordDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.healthControls.record(patientId, dto, session.account.id);
  }
}
