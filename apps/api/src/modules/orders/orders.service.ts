import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type StockOrderStatus } from '@prisma/client';
import {
  ApiErrorCode,
  apiError,
  type ApiErrorCodeValue,
} from '../../common/api-error';
import { chileDayStart } from '../../common/calendar-day';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import { advisoryLock } from '../pharmacy/lots';
import type { ListOrdersQueryDto } from './list-orders-query.dto';
import type {
  AnnulOrderDto,
  CreateOrderDto,
  OrderContentDto,
  OrderVersionDto,
  ReplaceOrderDto,
} from './order.dto';

export const ORDERS_PAGE_SIZE = 20;

const ACCOUNT = { select: { id: true, username: true } } as const;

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
  lines: {
    select: {
      id: true,
      quantity: true,
      medication: {
        select: { id: true, code: true, name: true, kind: true },
      },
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

function toView({ lines, ...header }: Stored) {
  return {
    ...header,
    totalQuantity: totalQuantity(lines),
    lines: [...lines].sort(
      (a, b) =>
        a.medication.name.localeCompare(b.medication.name, 'es') ||
        a.medication.code.localeCompare(b.medication.code),
    ),
  };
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
   * Sending the same `eventId` again answers the order it created and creates
   * nothing; with different content it is refused, unless the order changed
   * since, which is answered as it is.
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
          if (replay.version === 1 && !sameContent(replay, content))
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
      apply: (tx) =>
        tx.stockOrder.update({
          where: { id },
          data: { status: 'AWAITING_DISPATCH', sentById, sentAt: new Date() },
        }),
      made: (stored) => stored.status === 'AWAITING_DISPATCH',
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
