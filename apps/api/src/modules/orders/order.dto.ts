import {
  MedicationKind,
  ReceptionDocumentType,
  ReceptionReason,
  StockOrderAnnulmentReason,
  StockOrderPriority,
  StockOrderReason,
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
import { trimmed } from '../../common/trimmed';
import {
  IsDocumentNumber,
  ReceptionLineDto,
} from '../receptions/create-reception.dto';

export const MAX_ORDER_LINES = 200;
export const MAX_ORDER_QUANTITY = 1_000_000;
export const MAX_NOTE_LENGTH = 500;
// Far above what an order will reach, and its successor still fits the column.
const MAX_VERSION = 1_000_000_000;

export class OrderLineDto {
  /** An article of the catalog of the order's kind. */
  @IsUUID()
  medicationId!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_ORDER_QUANTITY)
  quantity!: number;
}

/** What an order asks for: given whole to create it or to replace it. */
export class OrderContentDto {
  @IsEnum(StockOrderReason)
  reason!: StockOrderReason;

  /** Where the units are to be received. */
  @IsUUID()
  warehouseId!: string;

  @IsEnum(MedicationKind)
  articleKind!: MedicationKind;

  @IsEnum(StockOrderPriority)
  priority!: StockOrderPriority;

  /** Not nullable: only an omitted value may skip validation. */
  @ValidateIf((body: OrderContentDto) => body.note !== undefined)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NOTE_LENGTH)
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_LINES)
  @ArrayUnique((line: OrderLineDto) => `${line?.medicationId}`, {
    message: 'lines must not repeat an article',
  })
  // ValidateNested alone lets a list inside the list through.
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  lines!: OrderLineDto[];
}

export class CreateOrderDto extends OrderContentDto {
  /** Chosen by the client: sending it again never orders twice. */
  @IsUUID()
  eventId!: string;
}

/** A change of an order names the version of it that was seen. */
export class OrderVersionDto {
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  version!: number;
}

export class ReplaceOrderDto extends OrderContentDto {
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  version!: number;
}

export class AnnulOrderDto extends OrderVersionDto {
  @IsEnum(StockOrderAnnulmentReason)
  reason!: StockOrderAnnulmentReason;

  @ValidateIf((body: AnnulOrderDto) => body.note !== undefined)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NOTE_LENGTH)
  note?: string;
}

export const MAX_DISPATCH_LINES = 400;

/** What the central warehouse sends for an order, by lot. */
export class DispatchOrderDto extends OrderVersionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DISPATCH_LINES)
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

export class RejectOrderDto extends OrderVersionDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}

/** The document that comes with a dispatch; the lines are the dispatched ones. */
export class ReceiveOrderDto extends OrderVersionDto {
  @IsEnum(ReceptionDocumentType)
  documentType!: ReceptionDocumentType;

  @IsDocumentNumber()
  documentNumber?: string;

  @IsEnum(ReceptionReason)
  reason!: ReceptionReason;
}
