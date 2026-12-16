import {
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
} from 'class-validator';

/**
 * The shape of a new record. The answers themselves are checked against the
 * latest version of the definition, which the service applies: their rules
 * live in the definition, not here.
 */
export class CreateHealthControlRecordDto {
  @IsString()
  @Matches(/^[a-z0-9-]{1,64}$/)
  definitionId!: string;

  @IsOptional()
  @IsUUID()
  encounterId?: string | null;

  @IsObject()
  answers!: Record<string, unknown>;
}
