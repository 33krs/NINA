import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trimmed } from '../../common/trimmed';

export const MAX_WAREHOUSE_NAME = 80;

export class CreateWarehouseDto {
  /** Short and fixed: it identifies the warehouse in reports. */
  @Matches(/^[A-Z0-9][A-Z0-9-]{1,19}$/, {
    message:
      'code must be 2 to 20 characters: capital letters, digits and hyphens',
  })
  code!: string;

  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_WAREHOUSE_NAME)
  name!: string;

  /**
   * Keeps stock but does not dispense it. Not nullable: only an omitted value
   * may skip validation, so an explicit null gets the same 400 as a bad one.
   */
  @ValidateIf((body: CreateWarehouseDto) => body.storageOnly !== undefined)
  @IsBoolean()
  storageOnly?: boolean;
}
