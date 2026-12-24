import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trimmed } from '../../common/trimmed';
import { MAX_WAREHOUSE_NAME } from './create-warehouse.dto';

// The code never changes. None of these is nullable: only an omitted field may
// skip validation, so an explicit null gets the same 400 as a bad value.
export class UpdateWarehouseDto {
  @ValidateIf((body: UpdateWarehouseDto) => body.name !== undefined)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_WAREHOUSE_NAME)
  name?: string;

  @ValidateIf((body: UpdateWarehouseDto) => body.storageOnly !== undefined)
  @IsBoolean()
  storageOnly?: boolean;

  @ValidateIf((body: UpdateWarehouseDto) => body.isActive !== undefined)
  @IsBoolean()
  isActive?: boolean;
}
