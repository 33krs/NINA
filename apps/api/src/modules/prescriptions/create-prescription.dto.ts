import { PosologyUnit, PrescriptionType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsCalendarDay } from '../../common/is-calendar-day';
import { trimmed } from '../../common/trimmed';
import { TIME_UNITS, type TimeUnit } from './posology';

export const MAX_PRESCRIPTION_ITEMS = 10;
export const MAX_ITEM_QUANTITY = 1000;
/** For the dose, and for the numbers of "cada" and "por". */
export const MAX_POSOLOGY_NUMBER = 1000;
export const MAX_INSTRUCTIONS = 500;
export const MAX_ORIGIN = 200;

/** An absent field is skipped, an explicit null is validated and refused. */
const given = (_dto: unknown, value: unknown) => value !== undefined;

/** IsNumber's own decimal-places check throws on a number such as 1e-7. */
const HasUpToTwoDecimals = () =>
  ValidateBy({
    name: 'hasUpToTwoDecimals',
    validator: {
      validate: (value: unknown) =>
        typeof value === 'number' && Number(value.toFixed(2)) === value,
      defaultMessage: () => '$property is a number with up to two decimals',
    },
  });

export class PosologyDto {
  @HasUpToTwoDecimals()
  @Min(0.01)
  @Max(MAX_POSOLOGY_NUMBER)
  dose!: number;

  @ValidateIf(given)
  @IsInt()
  @Min(1)
  @Max(MAX_POSOLOGY_NUMBER)
  every?: number;

  @ValidateIf(given)
  @IsIn(TIME_UNITS)
  everyUnit?: TimeUnit;

  @IsInt()
  @Min(1)
  @Max(MAX_POSOLOGY_NUMBER)
  duration!: number;

  @IsIn(Object.values(PosologyUnit))
  durationUnit!: PosologyUnit;
}

export class PrescriptionItemDto {
  @IsUUID()
  medicationId!: string;

  /**
   * The units to hand over. Left out when a posology gives them; with "vez" it
   * may go along, to say them.
   */
  @ValidateIf(given)
  @IsInt()
  @Min(1)
  @Max(MAX_ITEM_QUANTITY)
  quantity?: number;

  @ValidateIf(given)
  @IsObject()
  @ValidateNested()
  @Type(() => PosologyDto)
  posology?: PosologyDto;

  @ValidateIf(given)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_INSTRUCTIONS)
  instructions?: string;
}

/** What a new prescription says, however it was written. */
export class PrescriptionContentDto {
  /** One that names none is for morbidity. */
  @ValidateIf(given)
  @IsIn(Object.values(PrescriptionType))
  type?: PrescriptionType;

  /** The last day it can be dispensed; by default what its type gives. */
  @ValidateIf(given)
  @IsCalendarDay()
  validUntil?: string;

  /** "Con problemas renales": warns of the marked medications, never blocks. */
  @ValidateIf(given)
  @IsBoolean()
  renalImpairment?: boolean;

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

export class CreatePrescriptionDto extends PrescriptionContentDto {
  @IsUUID()
  encounterId!: string;

  /** "Receta externa": the patient buys it outside. Off when left out. */
  @ValidateIf(given)
  @IsBoolean()
  external?: boolean;
}

/** One pharmacy types from paper: an encounter or an origin, never both. */
export class CreatePaperPrescriptionDto extends PrescriptionContentDto {
  /** The day written on it; today when left out. */
  @ValidateIf(given)
  @IsCalendarDay()
  date?: string;

  /** A code of the list, or `diagnosisText`: one of the two. */
  @ValidateIf(given)
  @IsString()
  diagnosisCode?: string;

  @ValidateIf(given)
  @IsString()
  diagnosisText?: string;

  @ValidateIf(given)
  @IsUUID()
  encounterId?: string;

  @ValidateIf(given)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ORIGIN)
  origin?: string;
}
