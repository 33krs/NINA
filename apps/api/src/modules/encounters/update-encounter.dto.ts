import { EncounterStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DiagnosisInputDto } from './diagnosis-input.dto';
import { MAX_DIAGNOSES } from './encounter-diagnoses';

// The patient, appointment, professional, and date are fixed when the
// encounter is created; the global pipe rejects any field not declared here.
export class UpdateEncounterDto {
  // Unlike the SOAP fields, `status` is not nullable: only an omitted value may
  // skip validation, so an explicit null gets the same 400 as a bad value.
  @ValidateIf((body: UpdateEncounterDto) => body.status !== undefined)
  @IsEnum(EncounterStatus)
  status?: EncounterStatus;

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
  @ValidateIf((body: UpdateEncounterDto) => body.diagnoses !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_DIAGNOSES)
  @ValidateNested({ each: true })
  @Type(() => DiagnosisInputDto)
  diagnoses?: DiagnosisInputDto[];
}
