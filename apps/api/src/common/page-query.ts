import { Transform } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

// The upper bound keeps `skip` far below the 32-bit limit Prisma accepts.
export const MAX_PAGE = 100_000;

/**
 * `Number` also reads `1e2`, `0x10`, `+5` and ` 5 ` as a valid page. Those
 * non-canonical spellings of a page are refused (NaN fails `IsInt`); every
 * other input converts exactly as before, so existing 400s keep their details.
 */
export const toPageNumber = ({ value }: { value: unknown }): unknown => {
  if (typeof value !== 'string') return value;
  const page = Number(value);
  const acceptable = Number.isInteger(page) && page >= 1 && page <= MAX_PAGE;
  return acceptable && !/^-?\d+$/.test(value) ? Number.NaN : page;
};

/** The `?page=` query of a paginated list that takes no other parameter. */
export class PageQueryDto {
  @IsOptional()
  @Transform(toPageNumber)
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE)
  page?: number;
}
