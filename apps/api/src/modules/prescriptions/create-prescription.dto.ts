import { PrescriptionType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsUUID,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsCalendarDay } from '../../common/is-calendar-day';

export const MAX_PRESCRIPTION_ITEMS = 10;
export const MAX_ITEM_QUANTITY = 1000;

/** An absent field is skipped, an explicit null is validated and refused. */
const given = (_dto: unknown, value: unknown) => value !== undefined;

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

  /** One that names none is for morbidity. */
  @ValidateIf(given)
  @IsIn(Object.values(PrescriptionType))
  type?: PrescriptionType;

  /** The last day it can be dispensed; by default what its type gives. */
  @ValidateIf(given)
  @IsCalendarDay()
  validUntil?: string;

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
