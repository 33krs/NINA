import { StockMovementType } from '@prisma/client';
import { IsEnum, IsOptional, IsUUID, Matches } from 'class-validator';
import {
  IsCalendarDay,
  PLAUSIBLE_YEAR,
  YEAR_MESSAGE,
} from '../../common/is-calendar-day';
import { PageQueryDto } from '../../common/page-query';

/** The filters of RAYEN's movement search that this simulation has data for. */
export class ListMovementsQueryDto extends PageQueryDto {
  @IsOptional()
  @IsEnum(StockMovementType)
  type?: StockMovementType;

  @IsOptional()
  @IsUUID()
  originWarehouseId?: string;

  @IsOptional()
  @IsUUID()
  destinationWarehouseId?: string;

  /** An article: the movements with a line of it. */
  @IsOptional()
  @IsUUID()
  medicationId?: string;

  /** First and last day, on the Chile clock, both included. */
  @IsOptional()
  @IsCalendarDay()
  @Matches(PLAUSIBLE_YEAR, YEAR_MESSAGE)
  from?: string;

  @IsOptional()
  @IsCalendarDay()
  @Matches(PLAUSIBLE_YEAR, YEAR_MESSAGE)
  to?: string;
}
