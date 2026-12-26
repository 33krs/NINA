import { CalendarBlockType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  IsCalendarDay,
  PLAUSIBLE_YEAR,
  YEAR_MESSAGE,
} from '../../common/is-calendar-day';
import { trimmed } from '../../common/trimmed';

/** First and last day, both included; at most MOST_DAYS. */
export class ReadCalendarDto {
  @IsCalendarDay()
  @Matches(PLAUSIBLE_YEAR, YEAR_MESSAGE)
  from!: string;

  @IsCalendarDay()
  @Matches(PLAUSIBLE_YEAR, YEAR_MESSAGE)
  to!: string;
}

export class BlockDayDto {
  @IsCalendarDay()
  @Matches(PLAUSIBLE_YEAR, YEAR_MESSAGE)
  day!: string;

  @IsEnum(CalendarBlockType)
  type!: CalendarBlockType;

  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reason!: string;
}
