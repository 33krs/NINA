import { applyDecorators } from '@nestjs/common';
import {
  ReceptionDocumentType,
  ReceptionOriginType,
  ReceptionReason,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsObject,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsCalendarDay } from '../../common/is-calendar-day';
import { trimmed } from '../../common/trimmed';

export const MAX_RECEPTION_LINES = 50;
export const MAX_LINE_QUANTITY = 1_000_000;
export const MAX_UNIT_PRICE = 10_000_000;

export class ReceptionLineDto {
  /** An article of the catalog, a medication or a supply. */
  @IsUUID()
  medicationId!: string;

  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  lotNumber!: string;

  /** A calendar day; whether it has passed is checked against the Chile clock. */
  @IsCalendarDay()
  expirationDate!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_LINE_QUANTITY)
  quantity!: number;

  /** Whole Chilean pesos per unit. */
  @IsInt()
  @Min(0)
  @Max(MAX_UNIT_PRICE)
  unitPrice!: number;
}

/** A document number, required unless there is no document. */
export const IsDocumentNumber = () =>
  // Listed as TypeScript applies stacked decorators, so messages keep order.
  applyDecorators(
    MaxLength(30),
    MinLength(1),
    IsString(),
    Transform(trimmed),
    ValidateIf(
      (body: {
        documentType?: ReceptionDocumentType;
        documentNumber?: unknown;
      }) =>
        body.documentType !== ReceptionDocumentType.NONE ||
        body.documentNumber !== undefined,
    ),
  );

export class CreateReceptionDto {
  /** Chosen by the client: sending it again never receives twice. */
  @IsUUID()
  eventId!: string;

  @IsUUID()
  warehouseId!: string;

  @IsEnum(ReceptionOriginType)
  originType!: ReceptionOriginType;

  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  originName!: string;

  /** Not nullable: only an omitted value may skip validation. */
  @ValidateIf((body: CreateReceptionDto) => body.originRut !== undefined)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  originRut?: string;

  @IsEnum(ReceptionDocumentType)
  documentType!: ReceptionDocumentType;

  @IsDocumentNumber()
  documentNumber?: string;

  @IsEnum(ReceptionReason)
  reason!: ReceptionReason;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_RECEPTION_LINES)
  // One line per article, lot and expiry: the quantities are added up by the
  // sender, so what a replay must match is unambiguous.
  @ArrayUnique(
    (line: ReceptionLineDto) =>
      `${line?.medicationId}|${line?.lotNumber}|${line?.expirationDate}`,
    { message: 'lines must not repeat an article, lot and expiry' },
  )
  // ValidateNested alone lets a list inside the list through.
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ReceptionLineDto)
  lines!: ReceptionLineDto[];
}
