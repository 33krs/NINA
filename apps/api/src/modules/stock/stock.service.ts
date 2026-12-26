import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { chileDayStart } from '../../common/calendar-day';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import { isBatchExpired } from '../pharmacy/batch-expiry';
import {
  hasCalendarDate,
  prepareEligibleBatches,
} from '../pharmacy/prepare-eligible-batches';
import { freeStock, reservedByMedication } from '../pharmacy/reserved-stock';
import { dispenses } from '../pharmacy/lots';
import { articleHistory } from './article-history';
import type { HistoryQueryDto } from './history-query.dto';
import { recordedChanges } from './recorded-changes';

export const HISTORY_PAGE_SIZE = 20;

const ARTICLE = {
  id: true,
  code: true,
  name: true,
  kind: true,
  isActive: true,
  minimumStock: true,
  criticalStock: true,
  batches: {
    // An emptied lot has nothing to show.
    where: { stock: { gt: 0 } },
    select: {
      id: true,
      medicationId: true,
      lotNumber: true,
      expirationDate: true,
      stock: true,
      warehouse: {
        select: {
          id: true,
          code: true,
          name: true,
          isActive: true,
          storageOnly: true,
        },
      },
    },
  },
} satisfies Prisma.MedicationSelect;

type Article = Prisma.MedicationGetPayload<{ select: typeof ARTICLE }>;

function toBatchView(batch: Article['batches'][number], now: Date) {
  const { id, warehouse, lotNumber, stock } = batch;
  const expirationDate = batch.expirationDate.toISOString().slice(0, 10);
  return {
    id,
    warehouse,
    lotNumber,
    expirationDate,
    stock,
    expired: isBatchExpired(expirationDate, now),
    // The same rules that reserving and dispensing apply.
    dispensable:
      dispenses(warehouse) &&
      hasCalendarDate(batch) &&
      prepareEligibleBatches([batch], batch.medicationId, now).length === 1,
  };
}

function toEntry(article: Article, reserved: number, now: Date) {
  const { batches, ...fields } = article;
  const lots = batches
    .map((batch) => toBatchView(batch, now))
    .sort(
      (a, b) =>
        a.warehouse.name.localeCompare(b.warehouse.name, 'es') ||
        a.warehouse.code.localeCompare(b.warehouse.code) ||
        a.expirationDate.localeCompare(b.expirationDate) ||
        a.lotNumber.localeCompare(b.lotNumber) ||
        a.id.localeCompare(b.id),
    );
  const units = (counted: typeof lots) =>
    counted.reduce((sum, lot) => sum + lot.stock, 0);
  const eligible = units(lots.filter((lot) => lot.dispensable));
  return {
    article: fields,
    total: units(lots),
    eligible,
    reserved,
    available: freeStock({ eligible, reserved }),
    batches: lots,
  };
}

/** The stock of every article (docs/pharmacy-inventory.md). Read only. */
@Injectable()
export class StockService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Every active article, and an inactive one while it has stock or units
   * reserved, by name. Stock and reservations are read from one snapshot, so a
   * delivery in between is never seen by half.
   */
  async list() {
    // Reservations and lots are judged at the same instant.
    const now = new Date();
    const { articles, reserved } = await this.prisma.$transaction(
      async (tx) => {
        const articles = await tx.medication.findMany({ select: ARTICLE });
        const reserved = await reservedByMedication(
          tx,
          articles.map((article) => article.id),
          now,
        );
        return { articles, reserved };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return articles
      .map((article) => toEntry(article, reserved.get(article.id) ?? 0, now))
      .filter(
        (entry) =>
          entry.article.isActive || entry.total > 0 || entry.reserved > 0,
      )
      .sort(
        (a, b) =>
          a.article.name.localeCompare(b.article.name, 'es') ||
          a.article.code.localeCompare(b.article.code),
      );
  }

  /**
   * One page of the history of an article, newest first. The lots and what
   * changed them are read from one snapshot, so the balances add up.
   */
  async history(
    medicationId: string,
    { warehouseId, lotNumber, from, to, page = 1 }: HistoryQueryDto,
  ) {
    const { batches, changes } = await this.prisma.$transaction(
      async (tx) => {
        const article = await tx.medication.findUnique({
          where: { id: medicationId },
          select: { id: true },
        });
        if (!article)
          throw new NotFoundException(
            apiError(ApiErrorCode.ARTICLE_NOT_FOUND, 'Article not found'),
          );
        const batches = await tx.batch.findMany({
          where: { medicationId },
          select: {
            id: true,
            lotNumber: true,
            expirationDate: true,
            stock: true,
            warehouse: { select: { id: true, code: true, name: true } },
          },
        });
        return { batches, changes: await recordedChanges(tx, medicationId) };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const lines = articleHistory(
      batches.map((batch) => ({
        ...batch,
        expirationDate: batch.expirationDate.toISOString().slice(0, 10),
      })),
      changes,
      {
        warehouseId,
        lotNumber,
        since: from ? chileDayStart(from) : undefined,
        before: to ? chileDayStart(to, 1) : undefined,
      },
    );
    const start = (page - 1) * HISTORY_PAGE_SIZE;
    return paginated(lines.slice(start, start + HISTORY_PAGE_SIZE), {
      total: lines.length,
      page,
      pageSize: HISTORY_PAGE_SIZE,
    });
  }
}
