import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export const MAX_WAREHOUSE_NAME = 80;

/** What a name is once the spaces around it are gone. */
export const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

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

  /** Keeps stock but does not dispense it. */
  @IsOptional()
  @IsBoolean()
  storageOnly?: boolean;
}
