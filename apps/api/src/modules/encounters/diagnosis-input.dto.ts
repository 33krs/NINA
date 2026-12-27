import { IsBoolean, IsString, ValidateIf } from 'class-validator';

/**
 * One diagnosis of `diagnoses` in POST /encounters and PATCH /encounters/:id:
 * a `code` of the list or a `text` written by hand, which the service checks.
 */
export class DiagnosisInputDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  code?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  text?: string;

  @IsBoolean()
  isPrincipal!: boolean;
}
