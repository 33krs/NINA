import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import { isBatchExpired } from '../pharmacy/batch-expiry';
import type { CreateReceptionDto } from './create-reception.dto';

export const RECEPTIONS_PAGE_SIZE = 20;

/** A batch never holds more than this: far below what an `Int` column takes. */
export const MAX_BATCH_STOCK = 1_000_000_000;

const WAREHOUSE = { select: { id: true, code: true, name: true } } as const;

const DETAIL = {
  id: true,
  number: true,
  eventId: true,
  warehouse: WAREHOUSE,
  originType: true,
  originName: true,
  originRut: true,
  documentType: true,
  documentNumber: true,
  reason: true,
  receivedById: true,
  createdAt: true,
  lines: {
    select: {
      id: true,
      batchId: true,
      quantity: true,
      unitPrice: true,
      batch: {
        select: {
          lotNumber: true,
          expirationDate: true,
          medication: {
            select: { id: true, code: true, name: true, kind: true },
          },
        },
      },
    },
  },
} satisfies Prisma.StockReceptionSelect;

const SUMMARY = {
  id: true,
  number: true,
  createdAt: true,
  warehouse: WAREHOUSE,
  originName: true,
  documentType: true,
  documentNumber: true,
  reason: true,
  lines: { select: { quantity: true, unitPrice: true } },
} satisfies Prisma.StockReceptionSelect;

type Stored = Prisma.StockReceptionGetPayload<{ select: typeof DETAIL }>;

/** The request with its text trimmed and its absent fields made null. */
interface Request {
  readonly eventId: string;
  readonly warehouseId: string;
  readonly originType: CreateReceptionDto['originType'];
  readonly originName: string;
  readonly originRut: string | null;
  readonly documentType: CreateReceptionDto['documentType'];
  readonly documentNumber: string | null;
  readonly reason: CreateReceptionDto['reason'];
  readonly lines: readonly {
    readonly medicationId: string;
    readonly lotNumber: string;
    readonly expirationDate: string;
    readonly quantity: number;
    readonly unitPrice: number;
  }[];
}

function normalize(dto: CreateReceptionDto): Request {
  return {
    // A uuid column compares equal whatever the case; this is how it is shown.
    eventId: dto.eventId.toLowerCase(),
    warehouseId: dto.warehouseId,
    originType: dto.originType,
    originName: dto.originName.trim(),
    originRut: dto.originRut?.trim() ?? null,
    documentType: dto.documentType,
    documentNumber: dto.documentNumber?.trim() ?? null,
    reason: dto.reason,
    lines: dto.lines.map((line) => ({
      medicationId: line.medicationId,
      lotNumber: line.lotNumber.trim(),
      expirationDate: line.expirationDate,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
    })),
  };
}

const day = (date: Date) => date.toISOString().slice(0, 10);

function refuse(field: string, message: string): never {
  throw new BadRequestException({
    message: [message],
    details: [{ field, message }],
  });
}

/** One transaction holds this until it ends: others with the key wait. */
async function advisoryLock(tx: Prisma.TransactionClient, key: string) {
  await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

/** What identifies a line, whatever batch it ended up in. */
const lineKey = (line: {
  medicationId: string;
  lotNumber: string;
  expirationDate: string;
  quantity: number;
  unitPrice: number;
}) =>
  [
    line.medicationId,
    line.lotNumber,
    line.expirationDate,
    line.quantity,
    line.unitPrice,
  ].join('|');

/** Whether a stored reception is what this request asks for. */
function sameContent(stored: Stored, request: Request): boolean {
  const header =
    stored.warehouse.id === request.warehouseId &&
    stored.originType === request.originType &&
    stored.originName === request.originName &&
    stored.originRut === request.originRut &&
    stored.documentType === request.documentType &&
    stored.documentNumber === request.documentNumber &&
    stored.reason === request.reason;
  if (!header || stored.lines.length !== request.lines.length) return false;
  const have = stored.lines
    .map(({ batch, quantity, unitPrice }) =>
      lineKey({
        medicationId: batch.medication.id,
        lotNumber: batch.lotNumber,
        expirationDate: day(batch.expirationDate),
        quantity,
        unitPrice,
      }),
    )
    .sort();
  const want = request.lines.map(lineKey).sort();
  return have.every((key, index) => key === want[index]);
}

function toView(stored: Stored) {
  const lines = stored.lines
    .map(({ id, batchId, quantity, unitPrice, batch }) => ({
      id,
      batchId,
      medication: batch.medication,
      lotNumber: batch.lotNumber,
      expirationDate: day(batch.expirationDate),
      quantity,
      unitPrice,
    }))
    .sort(
      (a, b) =>
        a.medication.name.localeCompare(b.medication.name, 'es') ||
        a.medication.code.localeCompare(b.medication.code) ||
        a.lotNumber.localeCompare(b.lotNumber) ||
        a.expirationDate.localeCompare(b.expirationDate) ||
        a.id.localeCompare(b.id),
    );
  return {
    id: stored.id,
    number: stored.number,
    eventId: stored.eventId,
    warehouse: stored.warehouse,
    originType: stored.originType,
    originName: stored.originName,
    originRut: stored.originRut,
    documentType: stored.documentType,
    documentNumber: stored.documentNumber,
    reason: stored.reason,
    receivedById: stored.receivedById,
    createdAt: stored.createdAt,
    totalPrice: lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0),
    lines,
  };
}

export type ReceptionView = ReturnType<typeof toView>;

/**
 * Receptions of stock into a warehouse (docs/pharmacy-inventory.md). A
 * reception is append-only: what it added is never edited or deleted.
 */
@Injectable()
export class ReceptionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Adds the lines to the stock of a warehouse in one transaction, and answers
   * the reception that recorded it. Sending the same `eventId` again answers
   * that reception and receives nothing more; with different content it is
   * refused.
   *
   * Locks, always in this order, so nothing here can deadlock with reserving,
   * dispensing or a change of warehouse: the event, then the articles (sorted:
   * two receptions never create the same new lot twice), then the existing
   * batches of those articles in the warehouse by id, then the warehouse row
   * shared (a change of it waits for this reception, or is seen by it).
   */
  async receive(dto: CreateReceptionDto, receivedById: string) {
    const request = normalize(dto);
    const stored = await this.prisma.$transaction(
      async (tx) => {
        await advisoryLock(tx, `stock-reception:event:${request.eventId}`);
        const replay = await tx.stockReception.findUnique({
          where: { eventId: request.eventId },
          select: DETAIL,
        });
        if (replay) {
          // Answered as it was: the rules are not asked again.
          if (!sameContent(replay, request))
            throw new ConflictException(
              apiError(
                ApiErrorCode.RECEPTION_EVENT_MISMATCH,
                'This eventId was used for a different reception',
              ),
            );
          return replay;
        }

        const now = new Date();
        request.lines.forEach((line, index) => {
          if (isBatchExpired(line.expirationDate, now))
            refuse(
              `lines.${index}.expirationDate`,
              'expirationDate has already passed',
            );
        });
        const medicationIds = [
          ...new Set(request.lines.map((line) => line.medicationId)),
        ].sort();
        const articles = new Map(
          (
            await tx.medication.findMany({
              where: { id: { in: medicationIds } },
              select: { id: true, isActive: true },
            })
          ).map((article) => [article.id, article]),
        );
        request.lines.forEach((line, index) => {
          const article = articles.get(line.medicationId);
          if (!article)
            refuse(
              `lines.${index}.medicationId`,
              'lines has an article that does not exist',
            );
          if (!article.isActive)
            refuse(
              `lines.${index}.medicationId`,
              'lines has an article that is not active',
            );
        });

        for (const medicationId of medicationIds)
          await advisoryLock(tx, `stock-reception:article:${medicationId}`);
        const existing = await tx.$queryRaw<
          {
            id: string;
            medicationId: string;
            lotNumber: string;
            expirationDate: Date;
            stock: number;
          }[]
        >`
          SELECT "id", "medicationId", "lotNumber", "expirationDate", "stock"
          FROM "Batch"
          WHERE "warehouseId" = ${request.warehouseId}
            AND "medicationId" IN (${Prisma.join(medicationIds)})
          ORDER BY "id" FOR UPDATE
        `;
        const [warehouse] = await tx.$queryRaw<
          { id: string; isActive: boolean }[]
        >`SELECT "id", "isActive" FROM "Warehouse"
          WHERE "id" = ${request.warehouseId} FOR SHARE`;
        if (!warehouse) refuse('warehouseId', 'warehouseId does not exist');
        if (!warehouse.isActive)
          refuse('warehouseId', 'warehouseId is not active');

        const lines: {
          batchId: string;
          quantity: number;
          unitPrice: number;
        }[] = [];
        const ordered = [...request.lines].sort(
          (a, b) =>
            a.medicationId.localeCompare(b.medicationId) ||
            a.lotNumber.localeCompare(b.lotNumber) ||
            a.expirationDate.localeCompare(b.expirationDate),
        );
        for (const line of ordered) {
          const expiration = new Date(`${line.expirationDate}T00:00:00.000Z`);
          // `existing` is by id: the lowest id wins if a lot was ever split.
          const match = existing.find(
            (batch) =>
              batch.medicationId === line.medicationId &&
              batch.lotNumber === line.lotNumber &&
              batch.expirationDate.getTime() === expiration.getTime(),
          );
          let batchId: string;
          if (match) {
            if (match.stock + line.quantity > MAX_BATCH_STOCK)
              throw new ConflictException(
                apiError(
                  ApiErrorCode.RECEPTION_STOCK_LIMIT,
                  `A batch cannot hold more than ${MAX_BATCH_STOCK} units`,
                ),
              );
            await tx.batch.update({
              where: { id: match.id },
              data: { stock: { increment: line.quantity } },
            });
            batchId = match.id;
          } else {
            batchId = (
              await tx.batch.create({
                data: {
                  medicationId: line.medicationId,
                  warehouseId: request.warehouseId,
                  lotNumber: line.lotNumber,
                  expirationDate: expiration,
                  stock: line.quantity,
                },
                select: { id: true },
              })
            ).id;
          }
          lines.push({
            batchId,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
          });
        }
        return tx.stockReception.create({
          data: {
            eventId: request.eventId,
            warehouseId: request.warehouseId,
            originType: request.originType,
            originName: request.originName,
            originRut: request.originRut,
            documentType: request.documentType,
            documentNumber: request.documentNumber,
            reason: request.reason,
            receivedById,
            lines: { create: lines },
          },
          select: DETAIL,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    return toView(stored);
  }

  /** Newest first. */
  async list(page = 1) {
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.stockReception.findMany({
          select: SUMMARY,
          orderBy: { number: 'desc' },
          skip: (page - 1) * RECEPTIONS_PAGE_SIZE,
          take: RECEPTIONS_PAGE_SIZE,
        }),
        this.prisma.stockReception.count(),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(
      rows.map(({ lines, ...row }) => ({
        ...row,
        lineCount: lines.length,
        totalPrice: lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0),
      })),
      { total, page, pageSize: RECEPTIONS_PAGE_SIZE },
    );
  }

  async get(id: string) {
    const stored = await this.prisma.stockReception.findUnique({
      where: { id },
      select: DETAIL,
    });
    if (!stored)
      throw new NotFoundException(
        apiError(ApiErrorCode.RECEPTION_NOT_FOUND, 'Reception not found'),
      );
    return toView(stored);
  }
}
