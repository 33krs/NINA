import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  registerDecorator,
  ValidateIf,
  ValidateNested,
  type ValidationArguments,
} from 'class-validator';
import { trimmed } from '../../common/trimmed';
import {
  SHORTAGE_REASONS,
  type ShortageReason,
} from '../pharmacy/dispatch-plan';
import { ZONED_DATETIME } from '../appointments/reserve-appointment.dto';
import {
  MAX_ITEM_QUANTITY,
  MAX_PRESCRIPTION_ITEMS,
} from './create-prescription.dto';
import { IsCalendarDay } from '../../common/is-calendar-day';

const MAX_LOTS_PER_ITEM = 50;

/** A UUID means the same in any case; the stored ones are in lower case. */
const lowered = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.toLowerCase() : value;

/** With nothing delivered at all, the prescription is rejected, not dispatched. */
function DeliversSomething(): PropertyDecorator {
  return (target, propertyKey) =>
    registerDecorator({
      name: 'deliversSomething',
      target: target.constructor,
      propertyName: propertyKey as string,
      options: { message: 'items must deliver at least one unit' },
      validator: {
        validate: (value: unknown) =>
          Array.isArray(value) &&
          value.some(
            (item) =>
              Array.isArray((item as DispatchItemDto | null)?.lots) &&
              (item as DispatchItemDto).lots.length > 0,
          ),
      },
    });
}

/** A dispatch the patient takes names nobody else. */
function TakenByNobodyElse(): PropertyDecorator {
  return (target, propertyKey) =>
    registerDecorator({
      name: 'takenByNobodyElse',
      target: target.constructor,
      propertyName: propertyKey as string,
      options: {
        message:
          'pickedUpByPatient cannot go with a recipient or a homeDelivery',
      },
      validator: {
        validate: (_value: unknown, args?: ValidationArguments) => {
          const { recipient, homeDelivery } = args!.object as DispatchDto;
          return recipient === undefined && homeDelivery === undefined;
        },
      },
    });
}

export class DispatchLotDto {
  @Transform(lowered)
  @IsUUID()
  batchId!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_ITEM_QUANTITY)
  quantity!: number;
}

export class DispatchItemDto {
  @Transform(lowered)
  @IsUUID()
  itemId!: string;

  /** Empty for an item of which nothing is delivered. */
  @IsArray()
  @ArrayMaxSize(MAX_LOTS_PER_ITEM)
  @ArrayUnique((lot: DispatchLotDto) => lot?.batchId ?? lot, {
    message: 'lots must not repeat a batch',
  })
  // ValidateNested alone lets a list inside the list through.
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => DispatchLotDto)
  lots!: DispatchLotDto[];

  @ValidateIf(({ reason }: DispatchItemDto) => reason !== undefined)
  @IsIn(SHORTAGE_REASONS)
  reason?: ShortageReason;
}

/** A third party who receives the articles. */
export class RecipientDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  rut!: string;

  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  relationship!: string;
}

export class HomeDeliveryDto {
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  responsible!: string;

  /** With its offset, so it means one instant. */
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(ZONED_DATETIME)
  // The day after 9999-12-31 is not one the database driver takes.
  @Matches(/^[12]\d{3}-/, { message: 'at must be between 1000 and 2999' })
  at!: string;
}

/** The dispatch of a whole prescription. */
export class DispatchDto {
  /** Chosen by the client: sending it again never delivers twice. */
  @Transform(lowered)
  @IsUUID()
  eventId!: string;

  @Transform(lowered)
  @IsUUID()
  warehouseId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PRESCRIPTION_ITEMS)
  @ArrayUnique((item: DispatchItemDto) => item?.itemId ?? item, {
    message: 'items must not repeat an item',
  })
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => DispatchItemDto)
  @DeliversSomething()
  items!: DispatchItemDto[];

  /** Not nullable: only an omitted value may skip validation. */
  @ValidateIf(({ recipient }: DispatchDto) => recipient !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => RecipientDto)
  recipient?: RecipientDto;

  @ValidateIf(({ homeDelivery }: DispatchDto) => homeDelivery !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => HomeDeliveryDto)
  homeDelivery?: HomeDeliveryDto;

  /**
   * The patient takes it. Only true, and alone: left out when it is a third
   * party, a home delivery, or not said.
   */
  @ValidateIf(
    ({ pickedUpByPatient }: DispatchDto) => pickedUpByPatient !== undefined,
  )
  @Equals(true)
  @TakenByNobodyElse()
  pickedUpByPatient?: true;

  /** From when the next delivery can be made, instead of the calculated day. */
  @ValidateIf(
    ({ nextDispatchDate }: DispatchDto) => nextDispatchDate !== undefined,
  )
  @IsCalendarDay()
  nextDispatchDate?: string;
}
