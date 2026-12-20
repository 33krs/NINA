import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { PageQueryDto } from '../../common/page-query';
import type { VerifiedAccessSession } from '../auth/access-credential.service';
import { CLINICAL_ROLES, CurrentAccount, Roles } from '../auth/access-boundary';
import { CreateHealthProblemDto } from './create-health-problem.dto';
import { HealthProblemsService } from './health-problems.service';
import { ResolveHealthProblemDto } from './resolve-health-problem.dto';

@Controller('patients/:patientId/problems')
@Roles(...CLINICAL_ROLES)
export class PatientHealthProblemsController {
  constructor(private readonly problems: HealthProblemsService) {}

  @Get()
  list(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Query() { page }: PageQueryDto,
  ) {
    return this.problems.listForPatient(patientId, page);
  }

  @Post()
  add(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Body() dto: CreateHealthProblemDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.problems.add(patientId, dto, session.account.id);
  }

  @Post(':problemId/resolve')
  @HttpCode(200)
  resolve(
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('problemId', ParseUUIDPipe) problemId: string,
    @Body() dto: ResolveHealthProblemDto,
    @CurrentAccount() session: VerifiedAccessSession,
  ) {
    return this.problems.resolve(patientId, problemId, dto, session.account.id);
  }
}
