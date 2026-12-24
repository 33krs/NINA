import { IsAccountId } from '../../common/is-account-id';
import { IsISO8601, Matches } from 'class-validator';
import { ZONED_DATETIME } from './reserve-appointment.dto';

export class ListAppointmentsQueryDto {
  @IsAccountId()
  professionalId!: string;

  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(ZONED_DATETIME)
  @Matches(/^(?!.*-00:00$)/)
  from!: string;

  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(ZONED_DATETIME)
  @Matches(/^(?!.*-00:00$)/)
  to!: string;
}
