import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  ValidateIf,
} from 'class-validator';
import { SEXES, type SexValue } from '../patient-identification';

/**
 * The identification type and its fields are not here: a RUT assigned to a
 * patient without RUN makes it a RUN patient (the service does it), and no
 * update goes the other way. The RUT and the sex can be changed, never cleared,
 * so null is refused for both.
 */
export class UpdatePatientDto {
  @ValidateIf((input: UpdatePatientDto) => input.rut !== undefined)
  @IsString()
  @IsNotEmpty()
  rut?: string;

  @ValidateIf((input: UpdatePatientDto) => input.sex !== undefined)
  @IsIn(SEXES)
  sex?: SexValue;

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
