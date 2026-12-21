import {
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  GESTATIONAL_DAYS_MAX,
  GESTATIONAL_WEEKS_MAX,
  GESTATIONAL_WEEKS_MIN,
} from '../patient-gestation';
import {
  BIRTH_WEIGHT_GRAMS_MAX,
  BIRTH_WEIGHT_GRAMS_MIN,
} from '../patient-birth-weight';
import { SEXES, type SexValue } from '../patient-identification';
import {
  FONASA_TIERS,
  HEALTH_INSURANCES,
  type FonasaTierValue,
  type HealthInsuranceValue,
} from '../patient-insurance';

/**
 * The identification type and its fields are not here: a RUT assigned to a
 * patient without RUN makes it a RUN patient (the service does it), and no
 * update goes the other way. The RUT, the sex and the previsión can be changed,
 * never cleared, so null is refused for them. A tier only travels with its
 * previsión, and the gestational weeks with their days (the service checks it).
 */
export class UpdatePatientDto {
  @ValidateIf((input: UpdatePatientDto) => input.rut !== undefined)
  @IsString()
  @IsNotEmpty()
  rut?: string;

  @ValidateIf((input: UpdatePatientDto) => input.sex !== undefined)
  @IsIn(SEXES)
  sex?: SexValue;

  @ValidateIf((input: UpdatePatientDto) => input.healthInsurance !== undefined)
  @IsIn(HEALTH_INSURANCES)
  healthInsurance?: HealthInsuranceValue;

  @ValidateIf((input: UpdatePatientDto) => input.fonasaTier !== undefined)
  @IsIn(FONASA_TIERS)
  fonasaTier?: FonasaTierValue;

  @ValidateIf(
    (input: UpdatePatientDto) => input.gestationalWeeksAtBirth !== undefined,
  )
  @IsInt()
  @Min(GESTATIONAL_WEEKS_MIN)
  @Max(GESTATIONAL_WEEKS_MAX)
  gestationalWeeksAtBirth?: number;

  @ValidateIf(
    (input: UpdatePatientDto) => input.gestationalDaysAtBirth !== undefined,
  )
  @IsInt()
  @Min(0)
  @Max(GESTATIONAL_DAYS_MAX)
  gestationalDaysAtBirth?: number;

  @ValidateIf((input: UpdatePatientDto) => input.birthWeightGrams !== undefined)
  @IsInt()
  @Min(BIRTH_WEIGHT_GRAMS_MIN)
  @Max(BIRTH_WEIGHT_GRAMS_MAX)
  birthWeightGrams?: number;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  firstName?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  lastName?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  dateOfBirth?: string;

  @IsOptional()
  @IsUUID()
  familyId?: string;
}
