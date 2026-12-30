import { ValidateBy, ValidateIf } from 'class-validator';
import {
  VACCINE_CODE_MAX_LENGTH,
  isCalendarDate,
  isVaccineCode,
} from './simulated-immunization-rules';

export class AssignVaccineDto {
  @ValidateBy({
    name: 'isVaccineCode',
    validator: {
      validate: isVaccineCode,
      defaultMessage: () =>
        `vaccineCode must be a nonblank string of at most ${VACCINE_CODE_MAX_LENGTH} characters without control characters`,
    },
  })
  vaccineCode!: string;

  @ValidateIf((_object, value) => value !== undefined)
  @ValidateBy({
    name: 'isCalendarDate',
    validator: {
      validate: isCalendarDate,
      defaultMessage: () => 'plannedOn must be a real date as YYYY-MM-DD',
    },
  })
  plannedOn?: string;
}
