import { MedicationKind } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trimmed } from '../../common/trimmed';

export const MAX_ARTICLE_TEXT = 120;
export const MAX_STOCK_LEVEL = 1_000_000_000;

export class CreateArticleDto {
  /** Short and fixed: it identifies the article in reports. */
  @Matches(/^[A-Z0-9][A-Z0-9-]{1,29}$/, {
    message:
      'code must be 2 to 30 characters: capital letters, digits and hyphens',
  })
  code!: string;

  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ARTICLE_TEXT)
  name!: string;

  @IsEnum(MedicationKind)
  kind!: MedicationKind;

  /**
   * Required for a medication; a supply may have none. Not nullable: only an
   * omitted value may skip validation, so an explicit null gets the same 400
   * as a bad one.
   */
  @ValidateIf(
    (body: CreateArticleDto) =>
      body.kind === MedicationKind.MEDICATION ||
      body.activePrinciple !== undefined,
  )
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ARTICLE_TEXT)
  activePrinciple?: string;

  /** The stock view warns when fewer units than this are available. */
  @ValidateIf((body: CreateArticleDto) => body.minimumStock !== undefined)
  @IsInt()
  @Min(0)
  @Max(MAX_STOCK_LEVEL)
  minimumStock?: number;

  /** At this many available units or fewer the article is critical. */
  @ValidateIf((body: CreateArticleDto) => body.criticalStock !== undefined)
  @IsInt()
  @Min(0)
  @Max(MAX_STOCK_LEVEL)
  criticalStock?: number;

  /** "Precaución renal": off when left out, like the two below. */
  @ValidateIf((body: CreateArticleDto) => body.renalPrecaution !== undefined)
  @IsBoolean()
  renalPrecaution?: boolean;

  @ValidateIf((body: CreateArticleDto) => body.sentinel !== undefined)
  @IsBoolean()
  sentinel?: boolean;

  @ValidateIf((body: CreateArticleDto) => body.controlled !== undefined)
  @IsBoolean()
  controlled?: boolean;
}
