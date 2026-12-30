import { EncounterStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DiagnosisInputDto } from './diagnosis-input.dto';
import { MAX_DIAGNOSES } from './encounter-diagnoses';

export class CreateEncounterDto {
  @IsUUID()
  appointmentId!: string;

  @IsEnum(EncounterStatus)
  status!: EncounterStatus;

  @IsOptional()
  @IsString()
  symptoms?: string;

  @IsOptional()
  @IsString()
  soapSubjective?: string;

  @IsOptional()
  @IsString()
  soapObjective?: string;

  @IsOptional()
  @IsString()
  soapAssessment?: string;

  @IsOptional()
  @IsString()
  soapPlan?: string;

  // The whole list, written in place of the one the encounter has: `[]` clears
  // it. Not sent leaves it as it was, and null is not an array: 400.
  @ValidateIf((body: CreateEncounterDto) => body.diagnoses !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_DIAGNOSES)
  @ValidateNested({ each: true })
  @Type(() => DiagnosisInputDto)
  diagnoses?: DiagnosisInputDto[];
}
