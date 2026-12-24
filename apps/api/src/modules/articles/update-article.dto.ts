import { MedicationKind } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { trimmed } from '../../common/trimmed';
import { MAX_ARTICLE_TEXT } from './create-article.dto';

// The code never changes. None of these is nullable: only an omitted field may
// skip validation, so an explicit null gets the same 400 as a bad value.
export class UpdateArticleDto {
  @ValidateIf((body: UpdateArticleDto) => body.name !== undefined)
  @Transform(trimmed)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_ARTICLE_TEXT)
  name?: string;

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
}
