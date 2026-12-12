import { IsISO8601, IsString, Matches, MaxLength } from 'class-validator';
import { ZONED_DATETIME } from './reserve-appointment.dto';

export class ListAppointmentsQueryDto {
  @IsString()
  @Matches(/\S/)
  @MaxLength(128)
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
