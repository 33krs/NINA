import { IsString, ValidateIf } from 'class-validator';

/** The shape of the resolution of a problem; the day is checked by the service. */
export class ResolveHealthProblemDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  resolvedOn?: string;
}
