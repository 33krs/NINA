import { IsString, ValidateIf } from 'class-validator';

/**
 * The shape of a new problem: a `code` of the list or a `text` written by hand.
 * Which of them, and whether the day is real and not in the future, are checked
 * by the service, which names every wrong field at once; an explicit null is a
 * wrong shape, not "no day".
 */
export class CreateHealthProblemDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  code?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  text?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  startedOn?: string;
}
