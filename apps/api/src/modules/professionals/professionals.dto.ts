import { Profession } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trimmed } from '../../common/trimmed';

export const MAX_PROFESSIONAL_TEXT = 100;

export class CreateProfessionalDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_PROFESSIONAL_TEXT)
  name!: string;

  @IsEnum(Profession)
  profession!: Profession;

  /** Blank or null means none. */
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(MAX_PROFESSIONAL_TEXT)
  specialty?: string | null;
}

// Only the specialty can be cleared. For the others only an omitted field may
// skip validation, so an explicit null gets the same 400 as a bad value.
export class UpdateProfessionalDto {
  @ValidateIf((body: UpdateProfessionalDto) => body.name !== undefined)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_PROFESSIONAL_TEXT)
  name?: string;

  @ValidateIf((body: UpdateProfessionalDto) => body.profession !== undefined)
  @IsEnum(Profession)
  profession?: Profession;

  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(MAX_PROFESSIONAL_TEXT)
  specialty?: string | null;

  @ValidateIf((body: UpdateProfessionalDto) => body.isActive !== undefined)
  @IsBoolean()
  isActive?: boolean;
}
