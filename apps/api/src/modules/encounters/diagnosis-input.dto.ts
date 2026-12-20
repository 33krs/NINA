import { IsBoolean, IsString } from 'class-validator';

/** One diagnosis of `diagnoses` in POST /encounters and PATCH /encounters/:id. */
export class DiagnosisInputDto {
  @IsString()
  code!: string;

  @IsBoolean()
  isPrincipal!: boolean;
}
