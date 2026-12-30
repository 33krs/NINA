import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MedicationKind, Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { ARTICLE_NAME, compareArticles } from '../../common/article-name';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateArticleDto } from './create-article.dto';
import type { UpdateArticleDto } from './update-article.dto';

const SELECTION = {
  id: true,
  code: true,
  ...ARTICLE_NAME,
  activePrinciple: true,
  kind: true,
  isActive: true,
  minimumStock: true,
  criticalStock: true,
  renalPrecaution: true,
  sentinel: true,
  controlled: true,
} as const;

function refuse(field: string, message: string): never {
  throw new BadRequestException({
    message: [message],
    details: [{ field, message }],
  });
}

/** A critical stock above the minimum would warn late. */
function checkLevels(
  minimumStock: number | null | undefined,
  criticalStock: number | null | undefined,
) {
  if (
    minimumStock != null &&
    criticalStock != null &&
    criticalStock > minimumStock
  )
    refuse('criticalStock', 'criticalStock cannot be above minimumStock');
}

/**
 * The article catalog of the pharmacy (docs/pharmacy-inventory.md): the
 * medications and supplies that can be stocked. A medication that is active is
 * what prescribing offers; deactivating one never touches what was issued.
 */
@Injectable()
export class ArticlesService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const rows = await this.prisma.medication.findMany({ select: SELECTION });
    // Ordered here, not by the database: its collation is not ours to assume.
    return rows.sort(compareArticles);
  }

  async create({
    code,
    name,
    strength,
    form,
    kind,
    activePrinciple,
    minimumStock,
    criticalStock,
    renalPrecaution,
    sentinel,
    controlled,
  }: CreateArticleDto) {
    checkLevels(minimumStock, criticalStock);
    try {
      return await this.prisma.medication.create({
        data: {
          code,
          name,
          strength,
          form,
          kind,
          activePrinciple: activePrinciple ?? null,
          minimumStock,
          criticalStock,
          renalPrecaution,
          sentinel,
          controlled,
        },
        select: SELECTION,
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )
        throw new ConflictException(
          apiError(
            ApiErrorCode.ARTICLE_CODE_TAKEN,
            'An article with that code already exists',
          ),
        );
      throw error;
    }
  }

  /**
   * Changes an article. Turning a supply into a medication needs an active
   * principle in the same request or already stored; a medication that already
   * is one is never blocked by what it has stored (SQL could have left it a
   * blank one, and renaming or deactivating it must still work). The row stays
   * locked from the read to the write: the two stock levels are checked against
   * each other, and two changes at once could each pass on their own.
   */
  async update(id: string, changes: UpdateArticleDto) {
    const data = Object.fromEntries(
      Object.entries(changes).filter(([, value]) => value !== undefined),
    ) as UpdateArticleDto;
    if (!Object.keys(data).length)
      refuse(
        'body',
        'Send at least one of name, strength, form, activePrinciple, kind, isActive, minimumStock, criticalStock, renalPrecaution, sentinel and controlled',
      );
    return this.prisma.$transaction(async (tx) => {
      // NO KEY UPDATE: prescribing and receiving, which only refer to the
      // article, are not held back.
      await tx.$queryRaw`
        SELECT 1 FROM "Medication" WHERE "id" = ${id} FOR NO KEY UPDATE`;
      const current = await tx.medication.findUnique({
        where: { id },
        select: {
          kind: true,
          activePrinciple: true,
          minimumStock: true,
          criticalStock: true,
        },
      });
      if (!current)
        throw new NotFoundException(
          apiError(ApiErrorCode.ARTICLE_NOT_FOUND, 'Article not found'),
        );
      if (
        current.kind !== MedicationKind.MEDICATION &&
        data.kind === MedicationKind.MEDICATION &&
        !(data.activePrinciple ?? current.activePrinciple)
      )
        refuse(
          'activePrinciple',
          'activePrinciple is required for a medication',
        );
      // An omitted level keeps the stored one; null removes it.
      checkLevels(
        data.minimumStock === undefined
          ? current.minimumStock
          : data.minimumStock,
        data.criticalStock === undefined
          ? current.criticalStock
          : data.criticalStock,
      );
      return tx.medication.update({
        where: { id },
        data,
        select: SELECTION,
      });
    });
  }
}
