import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import type { FamilyRelationship } from '@prisma/client';
import {
  BACKGROUND_TEXT_MAX_LENGTH,
  FAMILY_CONDITION_MAX_LENGTH,
  FAMILY_HISTORY_MAX_ENTRIES,
  FAMILY_RELATIONSHIPS,
} from '../patient-background';

export class FamilyHistoryEntryDto {
  @IsString()
  @Matches(/\S/, { message: 'condition should not be blank' })
  @MaxLength(FAMILY_CONDITION_MAX_LENGTH)
  condition!: string;

  @IsIn(FAMILY_RELATIONSHIPS)
  relationship!: FamilyRelationship;
}

/** Every text is optional: absent, null and blank all mean nothing recorded. */
export class PatientBackgroundDto {
  @IsOptional()
  @IsString()
  @MaxLength(BACKGROUND_TEXT_MAX_LENGTH)
  surgeries?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(BACKGROUND_TEXT_MAX_LENGTH)
  allergies?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(BACKGROUND_TEXT_MAX_LENGTH)
  regularMedications?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(BACKGROUND_TEXT_MAX_LENGTH)
  habits?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(BACKGROUND_TEXT_MAX_LENGTH)
  other?: string | null;

  @ValidateIf(
    (input: PatientBackgroundDto) => input.familyHistory !== undefined,
  )
  @IsArray()
  @ArrayMaxSize(FAMILY_HISTORY_MAX_ENTRIES)
  @ValidateNested({ each: true })
  @Type(() => FamilyHistoryEntryDto)
  familyHistory?: FamilyHistoryEntryDto[];
}

/** Replaces the whole background; `version` is the one that was read. */
export class SavePatientBackgroundDto extends PatientBackgroundDto {
  @IsInt()
  @Min(0)
  version!: number;
}
