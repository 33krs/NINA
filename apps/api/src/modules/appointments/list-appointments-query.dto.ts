import { IsAccountId } from '../../common/is-account-id';
import { IsISO8601, Matches, ValidateIf } from 'class-validator';
import { ZONED_DATETIME } from './reserve-appointment.dto';

export class ListAppointmentsQueryDto {
  /** One professional; every professional when it is left out. */
  @ValidateIf(
    (query: ListAppointmentsQueryDto) => query.professionalId !== undefined,
  )
  @IsAccountId()
  professionalId?: string;

  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(ZONED_DATETIME)
  @Matches(/^(?!.*-00:00$)/)
  from!: string;

  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(ZONED_DATETIME)
  @Matches(/^(?!.*-00:00$)/)
  to!: string;
}
