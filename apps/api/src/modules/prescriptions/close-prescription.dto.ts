import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { trimmed } from '../../common/trimmed';

const MAX_REASON = 500;

/** RAYEN asks for 20 letters to close a prescription. */
export class ClosePrescriptionDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(20)
  @MaxLength(MAX_REASON)
  reason!: string;
}

export class RejectPrescriptionDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_REASON)
  reason!: string;
}
