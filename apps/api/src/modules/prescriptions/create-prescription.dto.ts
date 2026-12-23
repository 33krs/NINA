import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsObject,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export const MAX_PRESCRIPTION_ITEMS = 10;
export const MAX_ITEM_QUANTITY = 1000;

export class PrescriptionItemDto {
  @IsUUID()
  medicationId!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_ITEM_QUANTITY)
  quantity!: number;
}

export class CreatePrescriptionDto {
  @IsUUID()
  encounterId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PRESCRIPTION_ITEMS)
  // A medication goes once, with its whole quantity.
  @ArrayUnique((item: PrescriptionItemDto) => item?.medicationId ?? item, {
    message: 'items must not repeat a medication',
  })
  // ValidateNested alone lets a list inside the list through.
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => PrescriptionItemDto)
  items!: PrescriptionItemDto[];
}
