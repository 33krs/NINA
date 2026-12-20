import { IsString, ValidateIf } from 'class-validator';

/**
 * The shape of a new problem. Whether the code is in the catalog and whether
 * the day is real and not in the future are checked by the service, which
 * names every wrong field at once; an explicit null is a wrong shape, not
 * "no day".
 */
export class CreateHealthProblemDto {
  @IsString()
  code!: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  startedOn?: string;
}
