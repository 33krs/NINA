import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Put,
} from '@nestjs/common';
import {
  CLINICAL_ROLES,
  CurrentAccount,
  Roles,
} from '../modules/auth/access-boundary';
import type { VerifiedAccessSession } from '../modules/auth/access-credential.service';
import { SavePatientBackgroundDto } from './dto/patient-background.dto';
import { PatientBackgroundService } from './patient-background.service';

@Controller('patients/:patientId/background')
@Roles(...CLINICAL_ROLES)
export class PatientBackgroundController {
  constructor(private readonly background: PatientBackgroundService) {}

  @Get()
  read(@Param('patientId', ParseUUIDPipe) patientId: string) {
    return this.background.of(patientId);
  }

  @Put()
  save(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: SavePatientBackgroundDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.background.save(patientId, dto, session.account.id);
  }
}
