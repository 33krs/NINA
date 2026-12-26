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
import { articleHistory, type StockChange } from './article-history';
import type { HistoryQueryDto } from './history-query.dto';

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

/** Every record that changed the units of a lot of the article. */
async function recordedChanges(
  tx: Prisma.TransactionClient,
  medicationId: string,
): Promise<StockChange[]> {
  const where = { batch: { medicationId } };
  const received = await tx.stockReceptionLine.findMany({
    where,
    select: {
      id: true,
      batchId: true,
      quantity: true,
      reception: { select: { id: true, number: true, createdAt: true } },
    },
  });
  const dispatched = await tx.prescriptionDispensingAllocation.findMany({
    where,
    select: {
      id: true,
      batchId: true,
      quantity: true,
      dispensing: {
        select: {
          dispensedAt: true,
          prescription: { select: { id: true, number: true } },
        },
      },
    },
  });
  // A transfer stays within the article, so its destination needs no query.
  const moved = await tx.stockMovementLine.findMany({
    where,
    select: {
      id: true,
      batchId: true,
      destinationBatchId: true,
      quantity: true,
      movement: {
        select: {
          id: true,
          number: true,
          type: true,
          createdAt: true,
          annulment: { select: { createdAt: true } },
        },
      },
    },
  });

  return [
    ...received.map(({ id, batchId, quantity, reception }) => ({
      id,
      kind: 'RECEPTION' as const,
      at: reception.createdAt,
      reference: { id: reception.id, number: reception.number },
      movementType: null,
      batchId,
      quantity,
    })),
    ...dispatched.map(({ id, batchId, quantity, dispensing }) => ({
      id,
      kind: 'DISPATCH' as const,
      at: dispensing.dispensedAt,
      reference: dispensing.prescription,
      movementType: null,
      batchId,
      quantity: -quantity,
    })),
    ...moved.flatMap((line) => {
      const { movement, batchId, destinationBatchId, quantity } = line;
      const { annulment } = movement;
      const reference = { id: movement.id, number: movement.number };
      const change = (
        side: string,
        batch: string,
        units: number,
        annulledAt?: Date,
      ): StockChange => ({
        id: `${line.id}:${side}`,
        kind: annulledAt ? 'ANNULMENT' : 'MOVEMENT',
        at: annulledAt ?? movement.createdAt,
        reference,
        movementType: movement.type,
        batchId: batch,
        quantity: units,
      });
      const changes = [change('out', batchId, -quantity)];
      if (destinationBatchId)
        changes.push(change('in', destinationBatchId, quantity));
      if (annulment) {
        changes.push(
          change('back', batchId, quantity, annulment.createdAt),
          ...(destinationBatchId
            ? [
                change(
                  'taken',
                  destinationBatchId,
                  -quantity,
                  annulment.createdAt,
                ),
              ]
            : []),
        );
      }
      return changes;
    }),
  ];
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
