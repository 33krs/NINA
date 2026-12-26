import { Transform } from 'class-transformer';
import {
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  IsCalendarDay,
  PLAUSIBLE_YEAR,
  YEAR_MESSAGE,
} from '../../common/is-calendar-day';
import { PageQueryDto } from '../../common/page-query';
import { trimmed } from '../../common/trimmed';

export class HistoryQueryDto extends PageQueryDto {
  @IsOptional()
  @IsUUID()
  warehouseId?: string;

  /** A lot number, as it is written on the lot. */
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  lotNumber?: string;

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
