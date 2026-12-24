import { StockMovementReason, StockMovementType } from '@prisma/client';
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
  Validate,
  ValidateIf,
  ValidateNested,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { trimmed } from '../../common/trimmed';

export const MAX_MOVEMENT_LINES = 50;
export const MAX_MOVEMENT_QUANTITY = 1_000_000;

/** The reasons each type takes; a type that is not here has none. */
const REASONS = new Map<StockMovementType, readonly StockMovementReason[]>([
  ['INTERNAL_UNIT', ['EXCHANGE', 'DEMONSTRATION', 'REGULAR', 'SWAP', 'OTHER']],
  ['WASTE', ['EXPIRED', 'DAMAGED', 'LOST', 'STOCK_ADJUSTMENT', 'OTHER']],
]);

const goesToWarehouse = (type: StockMovementType) => type === 'TRANSFER';
const goesToSomeone = (type: StockMovementType) =>
  type !== 'TRANSFER' && type !== 'WASTE';

/** Checks a field against the type of the movement it belongs to. */
const typeOf = ({ object }: ValidationArguments) =>
  (object as CreateMovementDto).type;

@ValidatorConstraint()
class ReasonOfType implements ValidatorConstraintInterface {
  validate(value: StockMovementReason, args: ValidationArguments) {
    return REASONS.get(typeOf(args))?.includes(value) ?? false;
  }
  defaultMessage() {
    return 'reason must be one of the reasons of this type of movement';
  }
}

@ValidatorConstraint()
class AnotherWarehouseOfTransfer implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    const { originWarehouseId } = args.object as CreateMovementDto;
    return goesToWarehouse(typeOf(args)) && value !== originWarehouseId;
  }
  defaultMessage() {
    return 'destinationWarehouseId must be another warehouse, and only of a transfer';
  }
}

@ValidatorConstraint()
class NameOfReceiver implements ValidatorConstraintInterface {
  validate(_value: unknown, args: ValidationArguments) {
    return goesToSomeone(typeOf(args));
  }
  defaultMessage() {
    return 'destinationName does not belong to this type of movement';
  }
}

export class MovementLineDto {
  /** A lot of the origin warehouse. */
  @IsUUID()
  batchId!: string;

  @IsInt()
  @Min(1)
  @Max(MAX_MOVEMENT_QUANTITY)
  quantity!: number;
}

export class CreateMovementDto {
  /** Chosen by the client: sending it again never moves twice. */
  @IsUUID()
  eventId!: string;

  @IsEnum(StockMovementType)
  type!: StockMovementType;

  /** Required by an internal unit and a waste, refused in the other types. */
  @ValidateIf(
    ({ type, reason }: CreateMovementDto) =>
      REASONS.has(type) || reason !== undefined,
  )
  @Validate(ReasonOfType)
  reason?: StockMovementReason;

  @IsUUID()
  originWarehouseId!: string;

  /** Required by a transfer, refused in the other types. */
  @ValidateIf(
    ({ type, destinationWarehouseId }: CreateMovementDto) =>
      goesToWarehouse(type) || destinationWarehouseId !== undefined,
  )
  @IsUUID()
  @Validate(AnotherWarehouseOfTransfer)
  destinationWarehouseId?: string;

  /** Who receives it: refused in a transfer and a waste, else required. */
  @ValidateIf(
    ({ type, destinationName }: CreateMovementDto) =>
      goesToSomeone(type) || destinationName !== undefined,
  )
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  @Validate(NameOfReceiver)
  destinationName?: string;

  /** Not nullable: only an omitted value may skip validation. */
  @ValidateIf(({ note }: CreateMovementDto) => note !== undefined)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_MOVEMENT_LINES)
  @ArrayUnique((line: MovementLineDto) => line?.batchId, {
    message: 'lines must not repeat a lot',
  })
  // ValidateNested alone lets a list inside the list through.
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => MovementLineDto)
  lines!: MovementLineDto[];
}
