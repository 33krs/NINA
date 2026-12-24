import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ApiErrorCode,
  apiError,
  type ApiErrorCodeValue,
} from '../../common/api-error';
import { chileDayStart } from '../../common/calendar-day';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import { isBatchExpired } from '../pharmacy/batch-expiry';
import {
  breaksReservations,
  type LocatedBatch,
  type WarehouseUse,
} from '../pharmacy/deliverable-stock';
import {
  MAX_BATCH_STOCK,
  addToLot,
  advisoryLock,
  lockArticles,
  type Lot,
} from '../pharmacy/lots';
import { hasCalendarDate } from '../pharmacy/prepare-eligible-batches';
import type { CreateMovementDto } from './create-movement.dto';
import type { ListMovementsQueryDto } from './list-movements-query.dto';

export const MOVEMENTS_PAGE_SIZE = 20;

const WAREHOUSE = { select: { id: true, code: true, name: true } } as const;

const HEADER = {
  id: true,
  number: true,
  createdAt: true,
  type: true,
  reason: true,
  origin: WAREHOUSE,
  destination: WAREHOUSE,
  destinationName: true,
} satisfies Prisma.StockMovementSelect;

const DETAIL = {
  ...HEADER,
  eventId: true,
  note: true,
  recordedById: true,
  lines: {
    select: {
      id: true,
      batchId: true,
      destinationBatchId: true,
      quantity: true,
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
} satisfies Prisma.StockMovementSelect;

type Stored = Prisma.StockMovementGetPayload<{ select: typeof DETAIL }>;

type LocatedLot = Lot & { readonly warehouseId: string };

function refuse(field: string, message: string): never {
  throw new BadRequestException({
    message: [message],
    details: [{ field, message }],
  });
}
const conflict = (code: ApiErrorCodeValue, message: string) =>
  new ConflictException(apiError(code, message));

const day = (date: Date) => date.toISOString().slice(0, 10);

/** The request with its absent fields made null, as they are stored. */
const normalize = (dto: CreateMovementDto) => ({
  // A uuid column compares equal whatever the case; this is how it is shown.
  eventId: dto.eventId.toLowerCase(),
  type: dto.type,
  reason: dto.reason ?? null,
  originWarehouseId: dto.originWarehouseId,
  destinationWarehouseId: dto.destinationWarehouseId ?? null,
  destinationName: dto.destinationName?.trim() ?? null,
  note: dto.note?.trim() ?? null,
  lines: dto.lines.map(({ batchId, quantity }) => ({ batchId, quantity })),
});
type Request = ReturnType<typeof normalize>;

/** Whether a stored movement is what this request asks for. */
function sameContent(stored: Stored, request: Request): boolean {
  const lines = (list: readonly { batchId: string; quantity: number }[]) =>
    list.map(({ batchId, quantity }) => `${batchId}|${quantity}`).sort();
  return (
    stored.type === request.type &&
    stored.reason === request.reason &&
    stored.origin.id === request.originWarehouseId &&
    (stored.destination?.id ?? null) === request.destinationWarehouseId &&
    stored.destinationName === request.destinationName &&
    stored.note === request.note &&
    lines(stored.lines).join() === lines(request.lines).join()
  );
}

const totalQuantity = (lines: readonly { quantity: number }[]) =>
  lines.reduce((sum, line) => sum + line.quantity, 0);

function toView({ lines, ...header }: Stored) {
  return {
    ...header,
    totalQuantity: totalQuantity(lines),
    lines: lines
      .map(({ batch, ...line }) => ({
        ...line,
        medication: batch.medication,
        lotNumber: batch.lotNumber,
        expirationDate: day(batch.expirationDate),
      }))
      .sort(
        (a, b) =>
          a.medication.name.localeCompare(b.medication.name, 'es') ||
          a.medication.code.localeCompare(b.medication.code) ||
          a.lotNumber.localeCompare(b.lotNumber) ||
          a.expirationDate.localeCompare(b.expirationDate) ||
          a.id.localeCompare(b.id),
      ),
  };
}

/**
 * Movements of stock out of a warehouse (docs/pharmacy-inventory.md). Like a
 * reception, a movement is append-only: it is never edited or deleted.
 */
@Injectable()
export class MovementsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Takes the units of each lot out of its warehouse in one transaction, adds
   * them to the destination when it is a transfer, and answers the movement
   * that recorded it. Sending the same `eventId` again answers that movement
   * and moves nothing more; with different content it is refused.
   *
   * Locks, in the order receptions take them: the event, the articles, every
   * batch of those articles by id, then the warehouses, shared.
   */
  async record(dto: CreateMovementDto, recordedById: string) {
    const request = normalize(dto);
    const stored = await this.prisma.$transaction(
      async (tx) => {
        await advisoryLock(tx, `stock-movement:event:${request.eventId}`);
        const replay = await tx.stockMovement.findUnique({
          where: { eventId: request.eventId },
          select: DETAIL,
        });
        if (replay) {
          // Answered as it was: the rules are not asked again.
          if (!sameContent(replay, request))
            throw conflict(
              ApiErrorCode.MOVEMENT_EVENT_MISMATCH,
              'This eventId was used for a different movement',
            );
          return replay;
        }
        const lines = await this.move(tx, request);
        return tx.stockMovement.create({
          data: { ...request, recordedById, lines: { create: lines } },
          select: DETAIL,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    return toView(stored);
  }

  /** Applies the rules and changes the stock; answers the lines to record. */
  private async move(tx: Prisma.TransactionClient, request: Request) {
    // The article and the warehouse of a batch never change, so they can be
    // read before the locks that need them.
    const named = new Map(
      (
        await tx.batch.findMany({
          where: { id: { in: request.lines.map((line) => line.batchId) } },
          select: { id: true, medicationId: true, warehouseId: true },
        })
      ).map((batch) => [batch.id, batch]),
    );
    request.lines.forEach(({ batchId }, index) => {
      if (named.get(batchId)?.warehouseId !== request.originWarehouseId)
        refuse(
          `lines.${index}.batchId`,
          'lines has a lot that is not in the origin warehouse',
        );
    });
    const medicationIds = [
      ...new Set([...named.values()].map((batch) => batch.medicationId)),
    ];
    await lockArticles(tx, medicationIds);
    const lots = await tx.$queryRaw<LocatedLot[]>`
      SELECT "id", "medicationId", "warehouseId", "lotNumber", "expirationDate", "stock"
      FROM "Batch"
      WHERE "medicationId" IN (${Prisma.join(medicationIds)})
      ORDER BY "id" FOR UPDATE
    `;
    const warehouses = await this.lockWarehouses(tx, [
      ...lots.map((lot) => lot.warehouseId),
      ...(request.destinationWarehouseId
        ? [request.destinationWarehouseId]
        : []),
    ]);
    const destination = request.destinationWarehouseId
      ? warehouses.get(request.destinationWarehouseId)
      : null;
    if (destination === undefined)
      refuse('destinationWarehouseId', 'destinationWarehouseId does not exist');
    if (destination && !destination.isActive)
      refuse('destinationWarehouseId', 'destinationWarehouseId is not active');

    // Read after the locks: waiting for them may cross midnight.
    const now = new Date();
    const byId = new Map(lots.map((lot) => [lot.id, lot]));
    const leaving = request.lines.map(({ batchId, quantity }, index) => {
      const lot = byId.get(batchId)!;
      const good =
        hasCalendarDate(lot) && !isBatchExpired(day(lot.expirationDate), now);
      if (!good && request.type !== 'WASTE' && request.type !== 'TRANSFER')
        refuse(
          `lines.${index}.batchId`,
          'lines has an expired lot, which only a waste or a transfer can take',
        );
      if (lot.stock < quantity)
        throw conflict(
          ApiErrorCode.MOVEMENT_STOCK_SHORT,
          `Lot ${lot.lotNumber} has fewer units than asked`,
        );
      return { lot, quantity };
    });

    const located = lots.map((lot) => ({
      ...lot,
      warehouse: warehouses.get(lot.warehouseId)!,
    }));
    const taken = new Map(leaving.map((line) => [line.lot.id, line.quantity]));
    const after: LocatedBatch[] = located.map((lot) => ({
      ...lot,
      stock: lot.stock - (taken.get(lot.id) ?? 0),
    }));
    if (destination)
      for (const { lot, quantity } of leaving)
        after.push({
          ...lot,
          id: `${lot.id}:moved`,
          stock: quantity,
          warehouse: destination,
        });
    if (await breaksReservations(tx, located, after, now))
      throw conflict(
        ApiErrorCode.MOVEMENT_STOCK_RESERVED,
        'Issued prescriptions hold those units reserved',
      );

    const arriving = lots.filter(
      (lot) => lot.warehouseId === request.destinationWarehouseId,
    );
    const lines: Prisma.StockMovementLineUncheckedCreateWithoutMovementInput[] =
      [];
    for (const { lot, quantity } of leaving) {
      await tx.batch.update({
        where: { id: lot.id },
        data: { stock: { decrement: quantity } },
      });
      let destinationBatchId: string | null = null;
      if (request.destinationWarehouseId) {
        destinationBatchId = await addToLot(
          tx,
          arriving,
          request.destinationWarehouseId,
          {
            medicationId: lot.medicationId,
            lotNumber: lot.lotNumber,
            expirationDate: lot.expirationDate,
            stock: quantity,
          },
        );
        if (!destinationBatchId)
          throw conflict(
            ApiErrorCode.MOVEMENT_STOCK_LIMIT,
            `A batch cannot hold more than ${MAX_BATCH_STOCK} units`,
          );
      }
      lines.push({ batchId: lot.id, destinationBatchId, quantity });
    }
    return lines;
  }

  /** Shared, by id: a change of one waits for this, or is seen by it. */
  private async lockWarehouses(
    tx: Prisma.TransactionClient,
    ids: readonly string[],
  ) {
    const rows = await tx.$queryRaw<(WarehouseUse & { id: string })[]>`
      SELECT "id", "isActive", "storageOnly" FROM "Warehouse"
      WHERE "id" IN (${Prisma.join([...new Set(ids)])})
      ORDER BY "id" FOR SHARE
    `;
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Newest first. */
  async list({
    page = 1,
    type,
    originWarehouseId,
    destinationWarehouseId,
    medicationId,
    from,
    to,
  }: ListMovementsQueryDto) {
    const where: Prisma.StockMovementWhereInput = {
      type,
      originWarehouseId,
      destinationWarehouseId,
      ...(medicationId ? { lines: { some: { batch: { medicationId } } } } : {}),
      createdAt: {
        ...(from ? { gte: chileDayStart(from) } : {}),
        ...(to ? { lt: chileDayStart(to, 1) } : {}),
      },
    };
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.stockMovement.findMany({
          where,
          select: { ...HEADER, lines: { select: { quantity: true } } },
          orderBy: { number: 'desc' },
          skip: (page - 1) * MOVEMENTS_PAGE_SIZE,
          take: MOVEMENTS_PAGE_SIZE,
        }),
        this.prisma.stockMovement.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(
      rows.map(({ lines, ...row }) => ({
        ...row,
        lineCount: lines.length,
        totalQuantity: totalQuantity(lines),
      })),
      { total, page, pageSize: MOVEMENTS_PAGE_SIZE },
    );
  }

  async get(id: string) {
    const stored = await this.prisma.stockMovement.findUnique({
      where: { id },
      select: DETAIL,
    });
    if (!stored)
      throw new NotFoundException(
        apiError(ApiErrorCode.MOVEMENT_NOT_FOUND, 'Movement not found'),
      );
    return toView(stored);
  }
}
