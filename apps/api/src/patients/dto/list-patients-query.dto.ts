import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_PAGE, toPageNumber } from '../../common/page-query';
import {
  PATIENT_LIST_STATUSES,
  type PatientListStatus,
} from '../patient-status';

export class ListPatientsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  /** Which patients to list: the active ones when omitted. */
  @IsOptional()
  @IsIn(PATIENT_LIST_STATUSES)
  status?: PatientListStatus;

  @IsOptional()
  @Transform(toPageNumber)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  page?: number;
}
