import { EncounterStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString } from 'class-validator';

// The patient, appointment, professional, and date are fixed when the
// encounter is created; the global pipe rejects any field not declared here.
export class UpdateEncounterDto {
  @IsOptional()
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
