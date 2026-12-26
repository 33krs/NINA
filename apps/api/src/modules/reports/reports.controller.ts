import { Controller, Get, Query } from '@nestjs/common';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { MovementsReportDto, ReportPeriodDto } from './report-query.dto';
import { ReportsService } from './reports.service';

@Controller('reports')
@Roles(...CLINICAL_ROLES)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('dispatched')
  dispatched(@Query() query: ReportPeriodDto) {
    return this.reports.dispatched(query);
  }

  @Get('movements')
  movements(@Query() query: MovementsReportDto) {
    return this.reports.movements(query);
  }
}
