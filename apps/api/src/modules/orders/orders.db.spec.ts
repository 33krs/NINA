import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { chileDay } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import type { CreateOrderDto, OrderContentDto } from './order.dto';
import { OrdersService } from './orders.service';

// Opt-in like receptions.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('stock orders against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const authorId = randomUUID();
  const otherId = randomUUID();
  let n = 0;
  let prisma: PrismaService;
  let orders: OrdersService;

  const refusal = (status: number, code: string) => ({
    status,
    response: { code },
  });
  const badField = (field: string) => ({
    status: 400,
    response: { details: [{ field }] },
  });

  const warehouse = async (data: { isActive?: boolean } = {}) => {
    n += 1;
    return (
      await prisma.warehouse.create({
        data: {
          code: `O${run}-${n}`.toUpperCase(),
          name: `Warehouse ${n}`,
          ...data,
        },
      })
    ).id;
  };
  const article = async (
    state: {
      kind?: 'MEDICATION' | 'SUPPLY';
      name?: string;
      isActive?: boolean;
    } = {},
  ) => {
    n += 1;
    return (
      await prisma.medication.create({
        data: {
          code: `OR-${run}-${n}`,
          name: `Article ${n}`,
          activePrinciple: 'Test',
          ...state,
        },
      })
    ).id;
  };
  const content = (
    warehouseId: string,
    lines: OrderContentDto['lines'],
    over: Partial<OrderContentDto> = {},
  ): OrderContentDto => ({
    reason: 'MONTHLY',
    warehouseId,
    articleKind: 'MEDICATION',
    priority: 'NORMAL',
    lines,
    ...over,
  });
  const request = (
    warehouseId: string,
    lines: OrderContentDto['lines'],
    over: Partial<CreateOrderDto> = {},
  ): CreateOrderDto => ({
    eventId: randomUUID(),
    ...content(warehouseId, lines),
    ...over,
  });
  /** A new order of one article in its own warehouse. */
  const newOrder = async () => {
    const warehouseId = await warehouse();
    const medicationId = await article();
    const dto = request(warehouseId, [{ medicationId, quantity: 5 }]);
    const order = await orders.create(dto, authorId);
    return { order, dto, warehouseId, medicationId };
  };
  const stored = (id: string) =>
    prisma.stockOrder.findUniqueOrThrow({
      where: { id },
      include: { lines: { orderBy: { medicationId: 'asc' } } },
    });
  /** Expects the change to be refused like `expected`, leaving the order. */
  const unchanged = async (
    id: string,
    attempt: () => Promise<unknown>,
    expected: Record<string, unknown>,
  ) => {
    const before = await stored(id);
    await expect(attempt()).rejects.toMatchObject(expected);
    expect(await stored(id)).toEqual(before);
  };

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    orders = new OrdersService(prisma);
    await prisma.user.createMany({
      data: [
        { id: authorId, username: `or${run}` },
        { id: otherId, username: `ot${run}` },
      ].map((user) => ({
        ...user,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT' as const,
      })),
    });
  });

  afterAll(async () => prisma?.$disconnect());

  it('creates a new order with its number, author and lines by name', async () => {
    const warehouseId = await warehouse();
    const zinc = await article({ name: 'Zinc' });
    const amoxicillin = await article({ name: 'Amoxicillin' });
    const eventId = randomUUID();
    const first = await orders.create(
      request(
        warehouseId,
        [
          { medicationId: zinc, quantity: 3 },
          { medicationId: amoxicillin, quantity: 1_000_000 },
        ],
        {
          eventId: eventId.toUpperCase(),
          reason: 'OVER_CONSUMPTION',
          priority: 'URGENT',
          note: '  Winter  ',
        },
      ),
      authorId,
    );

    expect(first).toMatchObject({
      eventId,
      status: 'NEW',
      version: 1,
      reason: 'OVER_CONSUMPTION',
      priority: 'URGENT',
      articleKind: 'MEDICATION',
      note: 'Winter',
      warehouse: { id: warehouseId },
      createdBy: { id: authorId, username: `or${run}` },
      sentAt: null,
      sentBy: null,
      annulledAt: null,
      annulledBy: null,
      annulmentReason: null,
      annulmentNote: null,
      totalQuantity: 1_000_003,
      lines: [
        { medication: { id: amoxicillin }, quantity: 1_000_000 },
        { medication: { id: zinc }, quantity: 3 },
      ],
    });
    expect(await orders.get(first.id)).toEqual(first);
    const { order: second } = await newOrder();
    expect(second.number).toBeGreaterThan(first.number);
  });

  it('answers a repeated request with the order it created, only once', async () => {
    const { order, dto } = await newOrder();
    const again = await Promise.all([
      orders.create(dto, authorId),
      orders.create(dto, otherId),
    ]);
    expect(again).toEqual([order, order]);
    expect(
      await prisma.stockOrder.count({ where: { eventId: dto.eventId } }),
    ).toBe(1);

    const concurrent = request(dto.warehouseId, dto.lines);
    const [left, right] = await Promise.all([
      orders.create(concurrent, authorId),
      orders.create(concurrent, authorId),
    ]);
    expect(left).toEqual(right);

    for (const other of [
      { ...dto, priority: 'URGENT' as const },
      { ...dto, note: 'x' },
      { ...dto, lines: [{ ...dto.lines[0], quantity: 6 }] },
    ])
      await expect(orders.create(other, authorId)).rejects.toMatchObject(
        refusal(409, 'ORDER_EVENT_MISMATCH'),
      );
  });

  it('answers a repeated request with the order as it was sent since', async () => {
    const { order, dto } = await newOrder();
    const sent = await orders.submit(order.id, { version: 1 }, authorId);
    expect(await orders.create(dto, authorId)).toEqual(sent);
  });

  it('refuses a repeated request the order no longer holds', async () => {
    const { order, dto, warehouseId, medicationId } = await newOrder();
    const lines = [{ medicationId, quantity: 8 }];
    const edited = await orders.replace(order.id, {
      version: 1,
      ...content(warehouseId, lines),
    });
    // Neither what it asked for first nor anything else is silently dropped.
    for (const other of [
      dto,
      { ...dto, lines: [{ medicationId, quantity: 2 }] },
    ])
      await unchanged(
        order.id,
        () => orders.create(other, authorId),
        refusal(409, 'ORDER_EVENT_MISMATCH'),
      );
    expect(await orders.create({ ...dto, lines }, authorId)).toEqual(edited);
  });

  it('creates nothing it cannot order', async () => {
    const warehouseId = await warehouse();
    const good = await article();
    const supply = await article({ kind: 'SUPPLY' });
    const retired = await article({ isActive: false });
    const count = await prisma.stockOrder.count();
    const lines = (medicationId: string) => [
      { medicationId: good, quantity: 1 },
      { medicationId, quantity: 1 },
    ];
    for (const [dto, field] of [
      [request(randomUUID(), lines(await article())), 'warehouseId'],
      [
        request(await warehouse({ isActive: false }), lines(await article())),
        'warehouseId',
      ],
      [request(warehouseId, lines(randomUUID())), 'lines.1.medicationId'],
      [request(warehouseId, lines(retired)), 'lines.1.medicationId'],
      [request(warehouseId, lines(supply)), 'lines.1.medicationId'],
    ] as const)
      await expect(orders.create(dto, authorId)).rejects.toMatchObject(
        badField(field),
      );
    expect(await prisma.stockOrder.count()).toBe(count);

    const ofSupplies = await orders.create(
      request(warehouseId, [{ medicationId: supply, quantity: 1 }], {
        articleKind: 'SUPPLY',
      }),
      authorId,
    );
    expect(ofSupplies.articleKind).toBe('SUPPLY');
  });

  it('replaces a new order, once however often it is asked', async () => {
    const { order, dto } = await newOrder();
    const warehouseId = await warehouse();
    const medicationId = await article({ kind: 'SUPPLY' });
    const replacement = {
      version: 1,
      ...content(warehouseId, [{ medicationId, quantity: 9 }], {
        reason: 'OTHER',
        articleKind: 'SUPPLY',
        priority: 'URGENT',
        note: 'Changed',
      }),
    };
    const replaced = await orders.replace(order.id, replacement);
    expect(replaced).toMatchObject({
      id: order.id,
      number: order.number,
      eventId: dto.eventId,
      status: 'NEW',
      version: 2,
      reason: 'OTHER',
      priority: 'URGENT',
      articleKind: 'SUPPLY',
      note: 'Changed',
      warehouse: { id: warehouseId },
      createdBy: { id: authorId },
      totalQuantity: 9,
      lines: [{ medication: { id: medicationId }, quantity: 9 }],
    });
    expect(replaced.lines).toHaveLength(1);
    expect(await orders.replace(order.id, replacement)).toEqual(replaced);

    // Without a note, the one it had is gone.
    const bare = {
      version: 2,
      ...content(warehouseId, [{ medicationId, quantity: 9 }], {
        articleKind: 'SUPPLY',
      }),
    };
    expect(await orders.replace(order.id, bare)).toMatchObject({
      version: 3,
      note: null,
    });
    await unchanged(
      order.id,
      () => orders.replace(order.id, replacement),
      refusal(409, 'ORDER_CHANGED'),
    );
  });

  it('leaves a new order as it was when the replacement cannot be ordered', async () => {
    const { order, warehouseId, medicationId } = await newOrder();
    const supply = await article({ kind: 'SUPPLY' });
    await unchanged(
      order.id,
      () =>
        orders.replace(order.id, {
          version: 1,
          ...content(warehouseId, [
            { medicationId, quantity: 1 },
            { medicationId: supply, quantity: 1 },
          ]),
        }),
      badField('lines.1.medicationId'),
    );
    await unchanged(
      order.id,
      () =>
        orders.replace(order.id, {
          version: 1,
          ...content(randomUUID(), [{ medicationId, quantity: 1 }]),
        }),
      badField('warehouseId'),
    );
  });

  it('sends a new order, once however often it is asked', async () => {
    const { order, warehouseId, medicationId } = await newOrder();
    await unchanged(
      order.id,
      () => orders.submit(order.id, { version: 2 }, authorId),
      refusal(409, 'ORDER_CHANGED'),
    );
    const sent = await orders.submit(order.id, { version: 1 }, otherId);
    expect(sent).toMatchObject({
      status: 'AWAITING_DISPATCH',
      version: 2,
      sentBy: { id: otherId, username: `ot${run}` },
    });
    expect(sent.sentAt).toBeInstanceOf(Date);
    expect(await orders.submit(order.id, { version: 1 }, authorId)).toEqual(
      sent,
    );
    // Sent: it is no longer edited.
    for (const version of [1, 2])
      await unchanged(
        order.id,
        () =>
          orders.replace(order.id, {
            version,
            ...content(warehouseId, [{ medicationId, quantity: 1 }]),
          }),
        refusal(409, 'ORDER_NOT_EDITABLE'),
      );
    await unchanged(
      order.id,
      () => orders.submit(order.id, { version: 2 }, authorId),
      refusal(409, 'ORDER_NOT_EDITABLE'),
    );
  });

  it('annuls a new or a waiting order with its reason, once', async () => {
    for (const send of [false, true]) {
      const { order, warehouseId, medicationId } = await newOrder();
      if (send) await orders.submit(order.id, { version: 1 }, authorId);
      const version = send ? 2 : 1;
      const annulment = {
        version,
        reason: 'OTHER' as const,
        note: 'Duplicated',
      };
      const annulled = await orders.annul(order.id, annulment, otherId);
      expect(annulled).toMatchObject({
        status: 'ANNULLED',
        version: version + 1,
        annulmentReason: 'OTHER',
        annulmentNote: 'Duplicated',
        annulledBy: { id: otherId },
      });
      expect(annulled.annulledAt).toBeInstanceOf(Date);
      expect(annulled.sentAt === null).toBe(!send);
      expect(await orders.annul(order.id, annulment, authorId)).toEqual(
        annulled,
      );
      for (const attempt of [
        () => orders.annul(order.id, { ...annulment, note: 'Other' }, authorId),
        () =>
          orders.annul(
            order.id,
            { ...annulment, version: version + 1 },
            authorId,
          ),
        () => orders.submit(order.id, { version: version + 1 }, authorId),
        () =>
          orders.replace(order.id, {
            version: version + 1,
            ...content(warehouseId, [{ medicationId, quantity: 1 }]),
          }),
      ])
        await unchanged(order.id, attempt, refusal(409, 'ORDER_NOT_EDITABLE'));
    }
  });

  it('refuses to annul an order that changed since it was seen', async () => {
    const { order } = await newOrder();
    await orders.submit(order.id, { version: 1 }, authorId);
    await unchanged(
      order.id,
      () =>
        orders.annul(
          order.id,
          { version: 1, reason: 'TYPING_ERROR' },
          authorId,
        ),
      refusal(409, 'ORDER_CHANGED'),
    );
  });

  it('knows no order it does not have', async () => {
    const id = randomUUID();
    const warehouseId = await warehouse();
    const medicationId = await article();
    for (const attempt of [
      () => orders.get(id),
      () => orders.submit(id, { version: 1 }, authorId),
      () => orders.annul(id, { version: 1, reason: 'OTHER' }, authorId),
      () =>
        orders.replace(id, {
          version: 1,
          ...content(warehouseId, [{ medicationId, quantity: 1 }]),
        }),
    ])
      await expect(attempt()).rejects.toMatchObject(
        refusal(404, 'ORDER_NOT_FOUND'),
      );
  });

  it('lets one of two concurrent changes of an order through', async () => {
    for (let round = 0; round < 5; round += 1) {
      const { order, warehouseId, medicationId } = await newOrder();
      const results = await Promise.allSettled([
        orders.submit(order.id, { version: 1 }, authorId),
        orders.replace(order.id, {
          version: 1,
          ...content(warehouseId, [{ medicationId, quantity: 77 }]),
        }),
      ]);
      expect(
        results.filter(({ status }) => status === 'fulfilled'),
      ).toHaveLength(1);
      const after = await stored(order.id);
      expect(after.version).toBe(2);
      expect([after.status, after.lines[0].quantity]).toEqual(
        results[0].status === 'fulfilled'
          ? ['AWAITING_DISPATCH', 5]
          : ['NEW', 77],
      );
    }
  });

  it('lists the newest first and filters by state, reason and day', async () => {
    const { order: first } = await newOrder();
    const warehouseId = await warehouse();
    const second = await orders.create(
      request(
        warehouseId,
        [
          { medicationId: await article(), quantity: 2 },
          { medicationId: await article(), quantity: 3 },
        ],
        { reason: 'OTHER' },
      ),
      authorId,
    );
    await orders.submit(second.id, { version: 1 }, authorId);
    const today = chileDay(new Date());
    const ids = async (query: Parameters<OrdersService['list']>[0]) =>
      (await orders.list(query)).items.map((row) => row.id);

    const all = await orders.list({ from: today, to: today });
    expect(all.items.slice(0, 2).map((row) => row.id)).toEqual([
      second.id,
      first.id,
    ]);
    expect(all.items[0]).toMatchObject({
      number: second.number,
      status: 'AWAITING_DISPATCH',
      version: 2,
      lineCount: 2,
      totalQuantity: 5,
      reason: 'OTHER',
      warehouse: { id: warehouseId },
      createdBy: { id: authorId },
    });
    expect(all.items[0]).not.toHaveProperty('lines');
    expect(all.meta).toMatchObject({ page: 1, pageSize: 20 });

    expect(await ids({ status: 'NEW' })).not.toContain(second.id);
    expect(await ids({ status: 'NEW' })).toContain(first.id);
    expect(await ids({ reason: 'OTHER' })).toContain(second.id);
    expect(await ids({ reason: 'OTHER' })).not.toContain(first.id);
    expect(await ids({ to: '2020-01-01' })).toEqual([]);
    expect(await ids({ from: '2099-01-01' })).toEqual([]);
  });

  it('cannot hold an order whose columns contradict its state', async () => {
    const { order } = await newOrder();
    for (const data of [
      { status: 'ANNULLED' as const },
      { status: 'AWAITING_DISPATCH' as const },
      { sentAt: new Date(), sentById: authorId },
      { annulmentNote: 'x' },
      { note: ' ' },
    ])
      await expect(
        prisma.stockOrder.update({ where: { id: order.id }, data }),
      ).rejects.toThrow(/_check/);
    await expect(
      prisma.stockOrderLine.updateMany({
        where: { orderId: order.id },
        data: { quantity: 0 },
      }),
    ).rejects.toThrow(/_check/);
  });
});
