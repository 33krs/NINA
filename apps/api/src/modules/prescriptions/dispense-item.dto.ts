import { IsInt, IsUUID, Max, Min } from 'class-validator';
import { MAX_ITEM_QUANTITY } from './create-prescription.dto';

export class DispenseItemDto {
  @IsInt()
  @Min(1)
  @Max(MAX_ITEM_QUANTITY)
  quantity!: number;

  /** Chosen by the client: sending it again never delivers twice. */
  @IsUUID()
  eventId!: string;
}
