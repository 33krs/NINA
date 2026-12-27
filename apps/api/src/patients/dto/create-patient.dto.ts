import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  IDENTIFICATION_TYPES,
  SEXES,
  type IdentificationTypeValue,
  type SexValue,
} from '../patient-identification';
import {
  GESTATIONAL_DAYS_MAX,
  GESTATIONAL_WEEKS_MAX,
  GESTATIONAL_WEEKS_MIN,
} from '../patient-gestation';
import {
  BIRTH_WEIGHT_GRAMS_MAX,
  BIRTH_WEIGHT_GRAMS_MIN,
} from '../patient-birth-weight';
import { CreateHealthProblemDto } from '../../modules/health-problems/create-health-problem.dto';
import { PatientBackgroundDto } from './patient-background.dto';
import {
  FONASA_TIERS,
  HEALTH_INSURANCES,
  type FonasaTierValue,
  type HealthInsuranceValue,
} from '../patient-insurance';

export const PROBLEMS_AT_CREATION_MAX = 20;

/**
 * Each field on its own. Which identifier a type requires, and which it
 * forbids, is checked by the service (identificationViolations).
 *
 * An absent field is skipped, but an explicit null is validated (and refused),
 * never passed on to the service as if it were a value.
 */
const given = (field: keyof CreatePatientDto) => (input: CreatePatientDto) =>
  input[field] !== undefined;

export class CreatePatientDto {
  /** RUN when omitted, which is what every client sent before. */
  @ValidateIf(given('identificationType'))
  @IsIn(IDENTIFICATION_TYPES)
  identificationType?: IdentificationTypeValue;

  /** Required for a RUN patient (also when no type is given), as before. */
  @ValidateIf(
    (input: CreatePatientDto) =>
      (input.identificationType ?? 'RUN') === 'RUN' || input.rut !== undefined,
  )
  @IsString()
  @IsNotEmpty()
  rut?: string;

  @ValidateIf(given('motherId'))
  @IsUUID()
  motherId?: string;

  /** A mother who is not a patient, instead of `motherId`; both together. */
  @ValidateIf(given('motherName'))
  @IsString()
  motherName?: string;

  @ValidateIf(given('motherRut'))
  @IsString()
  motherRut?: string;

  /** Trimmed by the service, then 1 to 30 characters. */
  @ValidateIf(given('foreignDocumentNumber'))
  @IsString()
  foreignDocumentNumber?: string;

  @ValidateIf(given('foreignDocumentCountry'))
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  foreignDocumentCountry?: string;

  @IsIn(SEXES)
  sex!: SexValue;

  /** Required; whether the tier goes with it is checked by the service. */
  @IsIn(HEALTH_INSURANCES)
  healthInsurance!: HealthInsuranceValue;

  @ValidateIf(given('fonasaTier'))
  @IsIn(FONASA_TIERS)
  fonasaTier?: FonasaTierValue;

  /** Optional; the service checks that the two travel together. */
  @ValidateIf(given('gestationalWeeksAtBirth'))
  @IsInt()
  @Min(GESTATIONAL_WEEKS_MIN)
  @Max(GESTATIONAL_WEEKS_MAX)
  gestationalWeeksAtBirth?: number;

  @ValidateIf(given('gestationalDaysAtBirth'))
  @IsInt()
  @Min(0)
  @Max(GESTATIONAL_DAYS_MAX)
  gestationalDaysAtBirth?: number;

  /** Optional, in whole grams. */
  @ValidateIf(given('birthWeightGrams'))
  @IsInt()
  @Min(BIRTH_WEIGHT_GRAMS_MIN)
  @Max(BIRTH_WEIGHT_GRAMS_MAX)
  birthWeightGrams?: number;

  @IsString()
  @IsNotEmpty()
  firstName!: string;

  @IsString()
  @IsNotEmpty()
  lastName!: string;

  @IsDateString({ strict: true })
  dateOfBirth!: string;

  @IsOptional()
  @IsUUID()
  familyId?: string;

  /** The background and the active problems, stored with the patient or not at all. */
  @ValidateIf(given('background'))
  @IsObject()
  @ValidateNested()
  @Type(() => PatientBackgroundDto)
  background?: PatientBackgroundDto;

  @ValidateIf(given('problems'))
  @IsArray()
  @ArrayMaxSize(PROBLEMS_AT_CREATION_MAX)
  @ValidateNested({ each: true })
  @Type(() => CreateHealthProblemDto)
  problems?: CreateHealthProblemDto[];
}
