import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_PAGE, toPageNumber } from '../../common/page-query';

export class ListPatientsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Transform(toPageNumber)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  page?: number;
}
