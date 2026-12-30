import { MedicationKind } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trimmed } from '../../common/trimmed';
import { MAX_ARTICLE_TEXT, MAX_STOCK_LEVEL } from './create-article.dto';

// The code never changes. The strength, the form and the two stock levels are
// nullable, which removes them; for the rest only an omitted field may skip validation, so an explicit
// null gets the same 400 as a bad value.
export class UpdateArticleDto {
  @ValidateIf((body: UpdateArticleDto) => body.name !== undefined)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ARTICLE_TEXT)
  name?: string;

  @ValidateIf((body: UpdateArticleDto) => body.strength != null)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ARTICLE_TEXT)
  strength?: string | null;

  @ValidateIf((body: UpdateArticleDto) => body.form != null)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ARTICLE_TEXT)
  form?: string | null;

  @ValidateIf((body: UpdateArticleDto) => body.activePrinciple !== undefined)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ARTICLE_TEXT)
  activePrinciple?: string;

  @ValidateIf((body: UpdateArticleDto) => body.kind !== undefined)
  @IsEnum(MedicationKind)
  kind?: MedicationKind;

  @ValidateIf((body: UpdateArticleDto) => body.isActive !== undefined)
  @IsBoolean()
  isActive?: boolean;

  @ValidateIf((body: UpdateArticleDto) => body.minimumStock != null)
  @IsInt()
  @Min(0)
  @Max(MAX_STOCK_LEVEL)
  minimumStock?: number | null;

  @ValidateIf((body: UpdateArticleDto) => body.criticalStock != null)
  @IsInt()
  @Min(0)
  @Max(MAX_STOCK_LEVEL)
  criticalStock?: number | null;

  @ValidateIf((body: UpdateArticleDto) => body.renalPrecaution !== undefined)
  @IsBoolean()
  renalPrecaution?: boolean;

  @ValidateIf((body: UpdateArticleDto) => body.sentinel !== undefined)
  @IsBoolean()
  sentinel?: boolean;

  @ValidateIf((body: UpdateArticleDto) => body.controlled !== undefined)
  @IsBoolean()
  controlled?: boolean;
}
