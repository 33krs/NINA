import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  IsCalendarDay,
  PLAUSIBLE_YEAR,
  YEAR_MESSAGE,
} from '../../common/is-calendar-day';
import { PageQueryDto } from '../../common/page-query';
import {
  PRESCRIPTION_STATES,
  type PrescriptionState,
} from './prescription-state';

const MAX_NUMBER = 2_147_483_647;

/** The filters of RAYEN's dispatch search that this simulation has data for. */
export class ListPrescriptionsQueryDto extends PageQueryDto {
  @IsOptional()
  @IsUUID()
  patientId?: string;

  /** Only digits: `Number` also reads `1e2` or `0x10`. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value,
  )
  @IsInt()
  @Min(1)
  @Max(MAX_NUMBER)
  number?: number;

  /** An article: the prescriptions with an item of it. */
  @IsOptional()
  @IsUUID()
  medicationId?: string;

  /** Repeated for more than one: `state=TO_DISPATCH&state=PARTIAL`. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === undefined || Array.isArray(value) ? value : [value],
  )
  @IsIn(PRESCRIPTION_STATES, { each: true })
  @ArrayUnique()
  state?: PrescriptionState[];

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
