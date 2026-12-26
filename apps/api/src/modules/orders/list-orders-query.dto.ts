import { StockOrderReason, StockOrderStatus } from '@prisma/client';
import { IsEnum, IsOptional, Matches } from 'class-validator';
import {
  IsCalendarDay,
  PLAUSIBLE_YEAR,
  YEAR_MESSAGE,
} from '../../common/is-calendar-day';
import { PageQueryDto } from '../../common/page-query';

export class ListOrdersQueryDto extends PageQueryDto {
  @IsOptional()
  @IsEnum(StockOrderStatus)
  status?: StockOrderStatus;

  @IsOptional()
  @IsEnum(StockOrderReason)
  reason?: StockOrderReason;

  /** First and last day of creation, on the Chile clock, both included. */
  @IsOptional()
  @IsCalendarDay()
  @Matches(PLAUSIBLE_YEAR, YEAR_MESSAGE)
  from?: string;

  @IsOptional()
  @IsCalendarDay()
  @Matches(PLAUSIBLE_YEAR, YEAR_MESSAGE)
  to?: string;
}
