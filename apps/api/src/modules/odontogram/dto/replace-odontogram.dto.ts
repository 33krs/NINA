import { IsDefined, IsInt, Max, Min, ValidateIf } from 'class-validator';
import { type Prisma } from '@prisma/client';

export class ReplaceOdontogramDto {
  @IsDefined()
  teethStates!: Prisma.InputJsonValue;

  /**
   * The version the client read, so a write over a newer one is refused with a
   * 409 instead of replacing it. 0 means nothing was saved yet. Omitted, the
   * write replaces whatever is current. An explicit null is not "omitted".
   */
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(2_147_483_647)
  expectedVersion?: number;
}
