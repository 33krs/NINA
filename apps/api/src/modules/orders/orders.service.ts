import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type StockOrderStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import {
  ApiErrorCode,
  apiError,
  type ApiErrorCodeValue,
} from '../../common/api-error';
import { chileDayStart } from '../../common/calendar-day';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import { isBatchExpired } from '../pharmacy/batch-expiry';
import { advisoryLock } from '../pharmacy/lots';
import { storeReception } from '../receptions/receptions.service';
import type { ListOrdersQueryDto } from './list-orders-query.dto';
import type {
  AnnulOrderDto,
  CreateOrderDto,
  DispatchOrderDto,
  OrderContentDto,
  OrderVersionDto,
  ReceiveOrderDto,
  RejectOrderDto,
  ReplaceOrderDto,
} from './order.dto';

export const ORDERS_PAGE_SIZE = 20;
/** The origin of what a dispatch brings. */
export const SUPPLIER_NAME = 'Bodega Central';

const ACCOUNT = { select: { id: true, username: true } } as const;
const ARTICLE = {
  select: { id: true, code: true, name: true, kind: true },
} as const;

const HEADER = {
  id: true,
  number: true,
  status: true,
  version: true,
  reason: true,
  priority: true,
  articleKind: true,
  createdAt: true,
  createdBy: ACCOUNT,
  warehouse: { select: { id: true, code: true, name: true } },
} satisfies Prisma.StockOrderSelect;

const DETAIL = {
  ...HEADER,
  eventId: true,
  note: true,
  sentAt: true,
  sentBy: ACCOUNT,
  annulledAt: true,
  annulledBy: ACCOUNT,
  annulmentReason: true,
  annulmentNote: true,
  dispatchedAt: true,
  dispatchedBy: ACCOUNT,
  rejectedAt: true,
  rejectedBy: ACCOUNT,
  rejectionReason: true,
  reception: {
    select: {
      id: true,
      number: true,
      createdAt: true,
      receivedBy: ACCOUNT,
      documentType: true,
      documentNumber: true,
      reason: true,
    },
  },
  lines: { select: { id: true, quantity: true, medication: ARTICLE } },
  dispatchLines: {
    select: {
      id: true,
      lotNumber: true,
      expirationDate: true,
      quantity: true,
      unitPrice: true,
      medication: ARTICLE,
    },
  },
} satisfies Prisma.StockOrderSelect;

type Stored = Prisma.StockOrderGetPayload<{ select: typeof DETAIL }>;

function refuse(field: string, message: string): never {
  throw new BadRequestException({
    message: [message],
    details: [{ field, message }],
  });
}
const conflict = (code: ApiErrorCodeValue, message: string) =>
  new ConflictException(apiError(code, message));
const notFound = () =>
  new NotFoundException(
    apiError(ApiErrorCode.ORDER_NOT_FOUND, 'Order not found'),
  );

/** The content with its absent note made null, as it is stored. */
const normalize = (dto: OrderContentDto) => ({
  reason: dto.reason,
  warehouseId: dto.warehouseId,
  articleKind: dto.articleKind,
  priority: dto.priority,
  note: dto.note?.trim() ?? null,
  lines: dto.lines.map(({ medicationId, quantity }) => ({
    medicationId,
    quantity,
  })),
});
type Content = ReturnType<typeof normalize>;

/** Whether a stored order asks for what this content asks for. */
function sameContent(stored: Stored, content: Content): boolean {
  const lines = (list: Content['lines']) =>
    list
      .map(({ medicationId, quantity }) => `${medicationId}|${quantity}`)
      .sort()
      .join();
  return (
    stored.reason === content.reason &&
    stored.warehouse.id === content.warehouseId &&
    stored.articleKind === content.articleKind &&
    stored.priority === content.priority &&
    stored.note === content.note &&
    lines(
      stored.lines.map((line) => ({
        medicationId: line.medication.id,
        quantity: line.quantity,
      })),
    ) === lines(content.lines)
  );
}

/** The warehouse takes units, and every article is an active one of the kind. */
async function checkContent(tx: Prisma.TransactionClient, content: Content) {
  const warehouse = await tx.warehouse.findUnique({
    where: { id: content.warehouseId },
    select: { isActive: true },
  });
  if (!warehouse) refuse('warehouseId', 'warehouseId does not exist');
  if (!warehouse.isActive) refuse('warehouseId', 'warehouseId is not active');
  const articles = new Map(
    (
      await tx.medication.findMany({
        where: { id: { in: content.lines.map((line) => line.medicationId) } },
        select: { id: true, isActive: true, kind: true },
      })
    ).map((article) => [article.id, article]),
  );
  content.lines.forEach(({ medicationId }, index) => {
    const field = `lines.${index}.medicationId`;
    const article = articles.get(medicationId);
    if (!article) refuse(field, 'lines has an article that does not exist');
    if (!article.isActive)
      refuse(field, 'lines has an article that is not active');
    if (article.kind !== content.articleKind)
      refuse(field, 'lines has an article of another type than the order');
  });
}

const totalQuantity = (lines: readonly { quantity: number }[]) =>
  lines.reduce((sum, line) => sum + line.quantity, 0);

const byArticle = (
  a: { medication: { name: string; code: string } },
  b: { medication: { name: string; code: string } },
) =>
  a.medication.name.localeCompare(b.medication.name, 'es') ||
  a.medication.code.localeCompare(b.medication.code);

const day = (date: Date) => date.toISOString().slice(0, 10);

function toView({ lines, dispatchLines, ...header }: Stored) {
  return {
    ...header,
    totalQuantity: totalQuantity(lines),
    lines: [...lines].sort(byArticle),
    dispatchLines: dispatchLines
      .map(({ expirationDate, ...line }) => ({
        ...line,
        expirationDate: day(expirationDate),
      }))
      .sort(
        (a, b) =>
          byArticle(a, b) ||
          a.lotNumber.localeCompare(b.lotNumber) ||
          a.expirationDate.localeCompare(b.expirationDate),
      ),
  };
}

type Lot = DispatchOrderDto['lines'][number];

/** What identifies a dispatched lot and everything said about it. */
const lotKeys = (lots: readonly Lot[]) =>
  lots
    .map((lot) =>
      [
        lot.medicationId,
        lot.lotNumber,
        lot.expirationDate,
        lot.quantity,
        lot.unitPrice,
      ].join('|'),
    )
    .sort()
    .join();

/** Whether a stored order was dispatched with these lots. */
const sameLots = (stored: Stored, lots: readonly Lot[]) =>
  lotKeys(
    stored.dispatchLines.map(({ medication, expirationDate, ...line }) => ({
      ...line,
      medicationId: medication.id,
      expirationDate: day(expirationDate),
    })),
  ) === lotKeys(lots);

/** Only articles the order asks for, in lots that have not expired. */
function checkLots(
  asked: ReadonlySet<string>,
  lots: readonly Lot[],
  now: Date,
) {
  lots.forEach((lot, index) => {
    if (!asked.has(lot.medicationId))
      refuse(
        `lines.${index}.medicationId`,
        'lines has an article the order does not ask for',
      );
    if (isBatchExpired(lot.expirationDate, now))
      refuse(
        `lines.${index}.expirationDate`,
        'expirationDate has already passed',
      );
  });
}

/** Nothing is sent or dispatched while something of the order is inactive. */
async function checkActive(tx: Prisma.TransactionClient, id: string) {
  const inactive = await tx.stockOrder.count({
    where: {
      id,
      OR: [
        { warehouse: { isActive: false } },
        { lines: { some: { medication: { isActive: false } } } },
      ],
    },
  });
  if (inactive)
    throw conflict(
      ApiErrorCode.ORDER_INACTIVE_CONTENT,
      'The warehouse or an article of the order is not active',
    );
}

/** A change an order takes only while it is in one of the `from` states. */
interface Change {
  readonly version: number;
  readonly from: readonly StockOrderStatus[];
  apply(tx: Prisma.TransactionClient): Promise<unknown>;
  /** Whether the stored order is what this change leaves. */
  made(stored: Stored): boolean;
}

/**
 * Orders of articles to the central warehouse (docs/pharmacy-inventory.md). An
 * order moves no stock. It is edited while new, and every change names the
 * version it saw: a repeated change answers the same, and one made over an
 * older version is refused.
 */
@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Sending the same `eventId` again creates nothing: it answers the order if
   * it still holds that content, and is refused otherwise, so nothing sent is
   * ever dropped while answering success.
   */
  async create(dto: CreateOrderDto, createdById: string) {
    // A uuid column compares equal whatever the case; this is how it is shown.
    const eventId = dto.eventId.toLowerCase();
    const content = normalize(dto);
    const stored = await this.prisma.$transaction(
      async (tx) => {
        await advisoryLock(tx, `stock-order:event:${eventId}`);
        const replay = await tx.stockOrder.findUnique({
          where: { eventId },
          select: DETAIL,
        });
        if (replay) {
          if (!sameContent(replay, content))
            throw conflict(
              ApiErrorCode.ORDER_EVENT_MISMATCH,
              'This eventId was used for a different order',
            );
          return replay;
        }
        await checkContent(tx, content);
        const { lines, ...header } = content;
        return tx.stockOrder.create({
          data: { ...header, eventId, createdById, lines: { create: lines } },
          select: DETAIL,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    return toView(stored);
  }

  /** Changes the whole content of a new order. */
  replace(id: string, dto: ReplaceOrderDto) {
    const content = normalize(dto);
    return this.change(id, {
      version: dto.version,
      from: ['NEW'],
      apply: async (tx) => {
        await checkContent(tx, content);
        const { lines, ...header } = content;
        await tx.stockOrderLine.deleteMany({ where: { orderId: id } });
        await tx.stockOrder.update({
          where: { id },
          data: { ...header, lines: { create: lines } },
        });
      },
      made: (stored) => stored.status === 'NEW' && sameContent(stored, content),
    });
  }

  /** Sends a new order to the central warehouse, to wait for its dispatch. */
  submit(id: string, { version }: OrderVersionDto, sentById: string) {
    return this.change(id, {
      version,
      from: ['NEW'],
      apply: async (tx) => {
        await checkActive(tx, id);
        await tx.stockOrder.update({
          where: { id },
          data: { status: 'AWAITING_DISPATCH', sentById, sentAt: new Date() },
        });
      },
      made: (stored) => stored.status === 'AWAITING_DISPATCH',
    });
  }

  /**
   * Records what the central warehouse sends, by lot. It moves no stock: that
   * happens at the reception.
   */
  dispatch(
    id: string,
    { version, lines }: DispatchOrderDto,
    dispatchedById: string,
  ) {
    const lots = lines.map((line) => ({
      medicationId: line.medicationId,
      lotNumber: line.lotNumber.trim(),
      expirationDate: line.expirationDate,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
    }));
    return this.change(id, {
      version,
      from: ['AWAITING_DISPATCH'],
      apply: async (tx) => {
        await checkActive(tx, id);
        const asked = await tx.stockOrderLine.findMany({
          where: { orderId: id },
          select: { medicationId: true, quantity: true },
        });
        checkLots(
          new Set(asked.map((line) => line.medicationId)),
          lots,
          new Date(),
        );
        const short = asked.some(
          ({ medicationId, quantity }) =>
            totalQuantity(
              lots.filter((lot) => lot.medicationId === medicationId),
            ) < quantity,
        );
        await tx.stockOrder.update({
          where: { id },
          data: {
            status: short ? 'PARTIALLY_DISPATCHED' : 'DISPATCHED',
            dispatchedById,
            dispatchedAt: new Date(),
            dispatchLines: {
              create: lots.map((lot) => ({
                ...lot,
                expirationDate: new Date(`${lot.expirationDate}T00:00:00.000Z`),
              })),
            },
          },
        });
      },
      made: (stored) =>
        (stored.status === 'DISPATCHED' ||
          stored.status === 'PARTIALLY_DISPATCHED') &&
        sameLots(stored, lots),
    });
  }

  /** The central warehouse refuses a request, for good. */
  reject(id: string, dto: RejectOrderDto, rejectedById: string) {
    const rejectionReason = dto.reason.trim();
    return this.change(id, {
      version: dto.version,
      from: ['AWAITING_DISPATCH'],
      apply: (tx) =>
        tx.stockOrder.update({
          where: { id },
          data: {
            status: 'REJECTED',
            rejectedById,
            rejectedAt: new Date(),
            rejectionReason,
          },
        }),
      made: (stored) =>
        stored.status === 'REJECTED' &&
        stored.rejectionReason === rejectionReason,
    });
  }

  /**
   * Receives what was dispatched into the warehouse of the order. It is received
   * as sent, whatever became inactive or expired on the way.
   */
  receive(id: string, dto: ReceiveOrderDto, receivedById: string) {
    const document = {
      documentType: dto.documentType,
      documentNumber: dto.documentNumber?.trim() ?? null,
      reason: dto.reason,
    };
    return this.change(id, {
      version: dto.version,
      from: ['DISPATCHED', 'PARTIALLY_DISPATCHED'],
      apply: async (tx) => {
        const order = await tx.stockOrder.findUniqueOrThrow({
          where: { id },
          select: { warehouseId: true, dispatchLines: true },
        });
        const reception = await storeReception(
          tx,
          {
            ...document,
            eventId: randomUUID(),
            warehouseId: order.warehouseId,
            originType: 'INSTITUTION',
            originName: SUPPLIER_NAME,
            originRut: null,
            lines: order.dispatchLines.map((line) => ({
              medicationId: line.medicationId,
              lotNumber: line.lotNumber,
              expirationDate: day(line.expirationDate),
              quantity: line.quantity,
              unitPrice: line.unitPrice,
            })),
          },
          receivedById,
          { activeWarehouseOnly: false },
        );
        await tx.stockOrder.update({
          where: { id },
          data: { status: 'RECEIVED', receptionId: reception.id },
        });
      },
      made: (stored) =>
        stored.status === 'RECEIVED' &&
        stored.reception?.documentType === document.documentType &&
        stored.reception.documentNumber === document.documentNumber &&
        stored.reception.reason === document.reason,
    });
  }

  annul(id: string, dto: AnnulOrderDto, annulledById: string) {
    const annulmentNote = dto.note?.trim() ?? null;
    return this.change(id, {
      version: dto.version,
      from: ['NEW', 'AWAITING_DISPATCH'],
      apply: (tx) =>
        tx.stockOrder.update({
          where: { id },
          data: {
            status: 'ANNULLED',
            annulmentReason: dto.reason,
            annulmentNote,
            annulledById,
            annulledAt: new Date(),
          },
        }),
      made: (stored) =>
        stored.status === 'ANNULLED' &&
        stored.annulmentReason === dto.reason &&
        stored.annulmentNote === annulmentNote,
    });
  }

  private async change(id: string, { version, from, apply, made }: Change) {
    const stored = await this.prisma.$transaction(
      async (tx) => {
        // Raising the version locks the order: of two changes over the same
        // one, the second waits and then matches nothing.
        const { count } = await tx.stockOrder.updateMany({
          where: { id, version, status: { in: [...from] } },
          data: { version: { increment: 1 } },
        });
        if (count) await apply(tx);
        const order = await tx.stockOrder.findUnique({
          where: { id },
          select: DETAIL,
        });
        if (!order) throw notFound();
        // Nothing to apply: either this change was already made, or it cannot.
        if (!count && !(order.version === version + 1 && made(order))) {
          if (!from.includes(order.status))
            throw conflict(
              ApiErrorCode.ORDER_NOT_EDITABLE,
              'The state of the order does not allow this change',
            );
          throw conflict(
            ApiErrorCode.ORDER_CHANGED,
            'The order changed since it was read',
          );
        }
        return order;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    return toView(stored);
  }

  /** Newest first. */
  async list({ page = 1, status, reason, from, to }: ListOrdersQueryDto) {
    const where: Prisma.StockOrderWhereInput = {
      status,
      reason,
      createdAt: {
        ...(from ? { gte: chileDayStart(from) } : {}),
        ...(to ? { lt: chileDayStart(to, 1) } : {}),
      },
    };
    const [rows, total] = await this.prisma.$transaction(
      [
        this.prisma.stockOrder.findMany({
          where,
          select: { ...HEADER, lines: { select: { quantity: true } } },
          orderBy: { number: 'desc' },
          skip: (page - 1) * ORDERS_PAGE_SIZE,
          take: ORDERS_PAGE_SIZE,
        }),
        this.prisma.stockOrder.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    return paginated(
      rows.map(({ lines, ...row }) => ({
        ...row,
        lineCount: lines.length,
        totalQuantity: totalQuantity(lines),
      })),
      { total, page, pageSize: ORDERS_PAGE_SIZE },
    );
  }

  async get(id: string) {
    const stored = await this.prisma.stockOrder.findUnique({
      where: { id },
      select: DETAIL,
    });
    if (!stored) throw notFound();
    return toView(stored);
  }
}
