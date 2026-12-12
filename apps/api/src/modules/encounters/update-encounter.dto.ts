import { EncounterStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, ValidateIf } from 'class-validator';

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
}
