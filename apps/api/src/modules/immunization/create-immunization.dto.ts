import { IsUUID, ValidateBy, ValidateIf } from 'class-validator';
import {
  VACCINE_CODE_MAX_LENGTH,
  isCalendarDate,
  isVaccineCode,
} from './simulated-immunization-rules';

export class CreateImmunizationDto {
  @ValidateBy({
    name: 'isVaccineCode',
    validator: {
      validate: isVaccineCode,
      defaultMessage: () =>
        `vaccineCode must be a nonblank string of at most ${VACCINE_CODE_MAX_LENGTH} characters without control characters`,
    },
  })
  vaccineCode!: string;

  @ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: isCalendarDate,
      defaultMessage: () =>
        'dateAdministered must be a real date as YYYY-MM-DD',
    },
  })
  dateAdministered!: string;

  /** The pending assignment this dose fulfils; it stops being pending. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  assignmentId?: string;
}
