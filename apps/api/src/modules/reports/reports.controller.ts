import { Controller, Get, Query } from '@nestjs/common';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { PatientReportsService } from './patient-reports.service';
import {
  BalanceReportDto,
  MovementsReportDto,
  ReportPeriodDto,
} from './report-query.dto';
import { ReportsService } from './reports.service';

@Controller('reports')
@Roles(...CLINICAL_ROLES)
export class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly patients: PatientReportsService,
  ) {}

  @Get('dispatched')
  dispatched(@Query() query: ReportPeriodDto) {
    return this.reports.dispatched(query);
  }

  @Get('movements')
  movements(@Query() query: MovementsReportDto) {
    return this.reports.movements(query);
  }

  @Get('balance')
  balance(@Query() query: BalanceReportDto) {
    return this.reports.balance(query);
  }

  @Get('valued')
  valued(@Query() query: ReportPeriodDto) {
    return this.reports.valued(query);
  }

  @Get('hourly')
  hourly(@Query() query: ReportPeriodDto) {
    return this.reports.hourly(query);
  }

  @Get('paper')
  paper(@Query() query: ReportPeriodDto) {
    return this.reports.paper(query);
  }

  @Get('ges')
  ges() {
    return this.patients.ges();
  }

  @Get('sentinel')
  sentinel(@Query() query: ReportPeriodDto) {
    return this.patients.sentinel(query);
  }

  @Get('monitored-patients')
  monitoredPatients(@Query() query: ReportPeriodDto) {
    return this.patients.monitoredPatients(query);
  }

  @Get('age-diagnosis')
  ageDiagnosis(@Query() query: ReportPeriodDto) {
    return this.patients.ageDiagnosis(query);
  }
}
