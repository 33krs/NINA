import { StockMovementType } from '@prisma/client';
import { IsEnum, IsOptional, IsUUID, Matches } from 'class-validator';
import {
  IsCalendarDay,
  PLAUSIBLE_YEAR,
  YEAR_MESSAGE,
} from '../../common/is-calendar-day';

/** First and last day, on the Chile clock, both included; at most a year. */
export class ReportPeriodDto {
  @IsCalendarDay()
  @Matches(PLAUSIBLE_YEAR, YEAR_MESSAGE)
  from!: string;

  @IsCalendarDay()
  @Matches(PLAUSIBLE_YEAR, YEAR_MESSAGE)
  to!: string;
}

export class BalanceReportDto extends ReportPeriodDto {
  @IsOptional()
  @IsUUID()
  warehouseId?: string;
}

export class MovementsReportDto extends ReportPeriodDto {
  @IsOptional()
  @IsEnum(StockMovementType)
  type?: StockMovementType;
}
