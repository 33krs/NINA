import { Controller, Get, Query } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CLINICAL_ROLES, Roles } from '../auth/access-boundary';
import { searchDiagnoses } from './diagnosis-catalog';

export class ListDiagnosesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

/** The catalog of diagnoses an encounter can carry (docs/encounter-diagnosis.md). */
@Controller('diagnoses')
@Roles(...CLINICAL_ROLES)
export class DiagnosesController {
  @Get()
  search(@Query() { search }: ListDiagnosesQueryDto) {
    return searchDiagnoses(search);
  }
}
