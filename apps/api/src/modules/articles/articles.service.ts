import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MedicationKind, Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateArticleDto } from './create-article.dto';
import type { UpdateArticleDto } from './update-article.dto';

const SELECTION = {
  id: true,
  code: true,
  name: true,
  activePrinciple: true,
  kind: true,
  isActive: true,
} as const;

function refuse(field: string, message: string): never {
  throw new BadRequestException({
    message: [message],
    details: [{ field, message }],
  });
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
    return rows.sort(
      (a, b) =>
        a.name.localeCompare(b.name, 'es') || a.code.localeCompare(b.code),
    );
  }

  async create({ code, name, kind, activePrinciple }: CreateArticleDto) {
    try {
      return await this.prisma.medication.create({
        data: { code, name, kind, activePrinciple: activePrinciple ?? null },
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
   * blank one, and renaming or deactivating it must still work). No lock
   * is needed: a principle is never cleared, so no order of two changes leaves
   * a medication without one (and the database checks it as well).
   */
  async update(id: string, changes: UpdateArticleDto) {
    const data = Object.fromEntries(
      Object.entries(changes).filter(([, value]) => value !== undefined),
    ) as UpdateArticleDto;
    if (!Object.keys(data).length)
      refuse(
        'body',
        'Send at least one of name, activePrinciple, kind and isActive',
      );
    const current = await this.prisma.medication.findUnique({
      where: { id },
      select: { kind: true, activePrinciple: true },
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
      refuse('activePrinciple', 'activePrinciple is required for a medication');
    return this.prisma.medication.update({
      where: { id },
      data,
      select: SELECTION,
    });
  }
}
