import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import type { DispatchOrderDto, ReceiveOrderDto } from './order.dto';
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

type Line = DispatchOrderDto['lines'][number];

/** The other side of an order: its dispatch, rejection and reception. */
suite('the supply of a stock order against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const authorId = randomUUID();
  const supplierId = randomUUID();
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

  const article = async () => {
    n += 1;
    return (
      await prisma.medication.create({
        data: {
          code: `SU-${run}-${n}`,
          name: `Supplied ${n}`,
          activePrinciple: 'Test',
        },
      })
    ).id;
  };
  /** An order of one article per quantity, not sent yet. */
  const newOrder = async (quantities: number[]) => {
    n += 1;
    const warehouseId = (
      await prisma.warehouse.create({
        data: {
          code: `S${run}-${n}`.toUpperCase(),
          name: `Warehouse ${n}`,
        },
      })
    ).id;
    const ids: string[] = [];
    for (let at = 0; at < quantities.length; at += 1) ids.push(await article());
    const { id } = await orders.create(
      {
        eventId: randomUUID(),
        reason: 'MONTHLY',
        warehouseId,
        articleKind: 'MEDICATION',
        priority: 'NORMAL',
        lines: ids.map((medicationId, at) => ({
          medicationId,
          quantity: quantities[at],
        })),
      },
      authorId,
    );
    return { id, warehouseId, ids };
  };
  /** A sent order: version 2, waiting for its dispatch. */
  const sentOrder = async (quantities = [5]) => {
    const order = await newOrder(quantities);
    await orders.submit(order.id, { version: 1 }, authorId);
    return order;
  };
  const lot = (medicationId: string, over: Partial<Line> = {}): Line => ({
    medicationId,
    lotNumber: 'L1',
    expirationDate: '2030-01-31',
    quantity: 5,
    unitPrice: 120,
    ...over,
  });
  /** A dispatched order: version 3, waiting for its reception. */
  const dispatchedOrder = async () => {
    const order = await sentOrder([5, 8]);
    const lines = [
      lot(order.ids[0], { quantity: 3, lotNumber: 'A' }),
      lot(order.ids[0], { quantity: 2, lotNumber: 'B', unitPrice: 0 }),
      lot(order.ids[1], { quantity: 8 }),
    ];
    await orders.dispatch(order.id, { version: 2, lines }, supplierId);
    return { ...order, lines };
  };
  const receipt = (over: Partial<ReceiveOrderDto> = {}): ReceiveOrderDto => ({
    version: 3,
    documentType: 'DISPATCH_GUIDE',
    documentNumber: 'G-1',
    reason: 'PURCHASE',
    ...over,
  });
  const stored = (id: string) =>
    prisma.stockOrder.findUniqueOrThrow({
      where: { id },
      include: { dispatchLines: { orderBy: { lotNumber: 'asc' } } },
    });
  const batches = (warehouseId: string) =>
    prisma.batch.findMany({ where: { warehouseId } });
  /** The units each lot of the warehouse holds. */
  const stock = async (warehouseId: string) =>
    (await batches(warehouseId))
      .map((batch) => `${batch.lotNumber}:${batch.stock}`)
      .sort();
  /** Expects the change to be refused like `expected`, changing nothing. */
  const unchanged = async (
    order: { id: string; warehouseId: string },
    attempt: () => Promise<unknown>,
    expected: Record<string, unknown>,
  ) => {
    const before = [await stored(order.id), await batches(order.warehouseId)];
    await expect(attempt()).rejects.toMatchObject(expected);
    expect([await stored(order.id), await batches(order.warehouseId)]).toEqual(
      before,
    );
  };
  const notEditable = refusal(409, 'ORDER_NOT_EDITABLE');
  const inactive = refusal(409, 'ORDER_INACTIVE_CONTENT');

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    orders = new OrdersService(prisma);
    await prisma.user.createMany({
      data: [
        { id: authorId, username: `su${run}`, role: 'STUDENT' as const },
        { id: supplierId, username: `in${run}`, role: 'INSTRUCTOR' as const },
      ].map((user) => ({ ...user, passwordHash: 'not-a-real-hash' })),
    });
  });

  afterAll(async () => prisma?.$disconnect());

  it('dispatches a sent order by lot, without moving any stock', async () => {
    const order = await sentOrder([5]);
    const lines = [lot(order.ids[0], { lotNumber: ' L1 ' })];

    const view = await orders.dispatch(
      order.id,
      { version: 2, lines },
      supplierId,
    );

    expect(view).toMatchObject({
      status: 'DISPATCHED',
      version: 3,
      dispatchedBy: { id: supplierId },
      dispatchLines: [
        {
          medication: { id: order.ids[0] },
          lotNumber: 'L1',
          expirationDate: '2030-01-31',
          quantity: 5,
          unitPrice: 120,
        },
      ],
      reception: null,
    });
    expect(view.dispatchedAt).toBeInstanceOf(Date);
    expect(await batches(order.warehouseId)).toEqual([]);
  });

  it('is partial when an article gets fewer units than asked, or none', async () => {
    const dispatched = async (quantities: [number, number | null]) => {
      const order = await sentOrder([5, 5]);
      const lines = quantities.flatMap((quantity, at) =>
        quantity === null ? [] : [lot(order.ids[at], { quantity })],
      );
      return (
        await orders.dispatch(order.id, { version: 2, lines }, supplierId)
      ).status;
    };

    expect(await dispatched([5, 4])).toBe('PARTIALLY_DISPATCHED');
    expect(await dispatched([9, null])).toBe('PARTIALLY_DISPATCHED');
    expect(await dispatched([9, 5])).toBe('DISPATCHED');
  });

  it('adds up the lots of an article against what was asked', async () => {
    const order = await dispatchedOrder();

    expect((await stored(order.id)).status).toBe('DISPATCHED');
  });

  it('refuses an article that was not asked for, and an expired lot', async () => {
    const order = await sentOrder([5]);
    const send = (lines: Line[]) => () =>
      orders.dispatch(order.id, { version: 2, lines }, supplierId);
    const good = lot(order.ids[0]);

    await unchanged(
      order,
      send([good, lot(await article())]),
      badField('lines.1.medicationId'),
    );
    await unchanged(
      order,
      send([lot(order.ids[0], { expirationDate: '2020-01-01' })]),
      badField('lines.0.expirationDate'),
    );
  });

  it('rejects a sent order with its reason, for good', async () => {
    const order = await sentOrder();

    const view = await orders.reject(
      order.id,
      { version: 2, reason: '  Out of stock  ' },
      supplierId,
    );

    expect(view).toMatchObject({
      status: 'REJECTED',
      version: 3,
      rejectedBy: { id: supplierId },
      rejectionReason: 'Out of stock',
    });
    expect(view.rejectedAt).toBeInstanceOf(Date);
    await unchanged(
      order,
      () =>
        orders.annul(
          order.id,
          { version: 3, reason: 'TYPING_ERROR' },
          authorId,
        ),
      notEditable,
    );
    await unchanged(
      order,
      () =>
        orders.dispatch(
          order.id,
          { version: 3, lines: [lot(order.ids[0])] },
          supplierId,
        ),
      notEditable,
    );
  });

  it('dispatches or rejects only an order that is waiting', async () => {
    const order = await newOrder([5]);

    await unchanged(
      order,
      () =>
        orders.dispatch(
          order.id,
          { version: 1, lines: [lot(order.ids[0])] },
          supplierId,
        ),
      notEditable,
    );
    await unchanged(
      order,
      () => orders.reject(order.id, { version: 1, reason: 'No' }, supplierId),
      notEditable,
    );
  });

  it('answers a repeated dispatch or rejection, and refuses another one', async () => {
    const order = await sentOrder();
    const dto = { version: 2, lines: [lot(order.ids[0])] };
    const first = await orders.dispatch(order.id, dto, supplierId);

    expect(await orders.dispatch(order.id, dto, supplierId)).toEqual(first);
    await unchanged(
      order,
      () =>
        orders.dispatch(
          order.id,
          { version: 2, lines: [lot(order.ids[0], { unitPrice: 1 })] },
          supplierId,
        ),
      notEditable,
    );

    const other = await sentOrder();
    const rejection = { version: 2, reason: 'No' };
    const rejected = await orders.reject(other.id, rejection, supplierId);
    expect(await orders.reject(other.id, rejection, supplierId)).toEqual(
      rejected,
    );
    await unchanged(
      other,
      () => orders.reject(other.id, { version: 2, reason: 'X' }, supplierId),
      notEditable,
    );
  });

  it.each(['warehouse', 'article'] as const)(
    'neither sends nor dispatches while the %s is inactive',
    async (what) => {
      const deactivate = (order: { warehouseId: string; ids: string[] }) =>
        what === 'warehouse'
          ? prisma.warehouse.update({
              where: { id: order.warehouseId },
              data: { isActive: false },
            })
          : prisma.medication.update({
              where: { id: order.ids[1] },
              data: { isActive: false },
            });
      const unsent = await newOrder([5, 5]);
      const sent = await sentOrder([5, 5]);
      await deactivate(unsent);
      await deactivate(sent);

      await unchanged(
        unsent,
        () => orders.submit(unsent.id, { version: 1 }, authorId),
        inactive,
      );
      // The article that is still active is not dispatched either.
      await unchanged(
        sent,
        () =>
          orders.dispatch(
            sent.id,
            { version: 2, lines: [lot(sent.ids[0])] },
            supplierId,
          ),
        inactive,
      );
      // The ways out stay open.
      await orders.reject(sent.id, { version: 2, reason: 'No' }, supplierId);
      await orders.annul(
        unsent.id,
        { version: 1, reason: 'STAFF_DECISION' },
        authorId,
      );
    },
  );

  it('receives a dispatched order into the stock of its warehouse', async () => {
    const order = await dispatchedOrder();

    const view = await orders.receive(order.id, receipt(), authorId);

    expect(view).toMatchObject({
      status: 'RECEIVED',
      version: 4,
      reception: {
        documentType: 'DISPATCH_GUIDE',
        documentNumber: 'G-1',
        reason: 'PURCHASE',
        receivedBy: { id: authorId },
      },
    });
    expect(await stock(order.warehouseId)).toEqual(['A:3', 'B:2', 'L1:8']);
    const reception = await prisma.stockReception.findUniqueOrThrow({
      where: { id: view.reception?.id },
      include: { lines: { include: { batch: true } } },
    });
    expect(reception).toMatchObject({
      number: view.reception?.number,
      warehouseId: order.warehouseId,
      originType: 'INSTITUTION',
      originName: 'Bodega Central',
      originRut: null,
      receivedById: authorId,
    });
    expect(
      reception.lines
        .map(
          (line) =>
            `${line.batch.lotNumber}:${line.quantity}:${line.unitPrice}`,
        )
        .sort(),
    ).toEqual(['A:3:120', 'B:2:0', 'L1:8:120']);
  });

  it('does not receive an order twice', async () => {
    const order = await dispatchedOrder();

    const [first, second] = await Promise.all([
      orders.receive(order.id, receipt(), authorId),
      orders.receive(order.id, receipt(), authorId),
    ]);
    const third = await orders.receive(order.id, receipt(), authorId);

    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(await stock(order.warehouseId)).toEqual(['A:3', 'B:2', 'L1:8']);
    await unchanged(
      order,
      () =>
        orders.receive(order.id, receipt({ documentNumber: 'G-2' }), authorId),
      notEditable,
    );
    await unchanged(
      order,
      () => orders.receive(order.id, receipt({ version: 4 }), authorId),
      notEditable,
    );
  });

  it('receives what was dispatched, whatever changed on the way', async () => {
    const order = await dispatchedOrder();
    await prisma.warehouse.update({
      where: { id: order.warehouseId },
      data: { isActive: false },
    });
    await prisma.medication.updateMany({
      where: { id: { in: order.ids } },
      data: { isActive: false },
    });
    await prisma.stockOrderDispatchLine.updateMany({
      where: { orderId: order.id, lotNumber: 'L1' },
      data: { expirationDate: new Date('2020-01-01T00:00:00.000Z') },
    });

    await orders.receive(order.id, receipt(), authorId);

    expect(await stock(order.warehouseId)).toEqual(['A:3', 'B:2', 'L1:8']);
  });

  it('receives only an order that was dispatched', async () => {
    const unsent = await newOrder([5]);
    const sent = await sentOrder();
    const rejected = await sentOrder();
    await orders.reject(rejected.id, { version: 2, reason: 'No' }, supplierId);

    for (const [order, version] of [
      [unsent, 1],
      [sent, 2],
      [rejected, 3],
    ] as const)
      await unchanged(
        order,
        () => orders.receive(order.id, receipt({ version }), authorId),
        notEditable,
      );
  });

  it('receives nothing when a lot would pass the limit of a batch', async () => {
    const order = await dispatchedOrder();
    await prisma.batch.create({
      data: {
        medicationId: order.ids[1],
        warehouseId: order.warehouseId,
        lotNumber: 'L1',
        expirationDate: new Date('2030-01-31T00:00:00.000Z'),
        stock: 1_000_000_000,
      },
    });

    await unchanged(
      order,
      () => orders.receive(order.id, receipt(), authorId),
      refusal(409, 'RECEPTION_STOCK_LIMIT'),
    );
  });

  it('receives the 400 lots a dispatch admits', async () => {
    const order = await sentOrder([400]);
    const lines = Array.from({ length: 400 }, (_, at) =>
      lot(order.ids[0], { lotNumber: `L${at}`, quantity: 1 }),
    );
    await orders.dispatch(order.id, { version: 2, lines }, supplierId);

    await orders.receive(order.id, receipt(), authorId);

    expect(await batches(order.warehouseId)).toHaveLength(400);
  });

  it('lets only one of two answers over the same version happen', async () => {
    type Sent = Awaited<ReturnType<typeof sentOrder>>;
    const rivals = [
      (order: Sent) =>
        orders.annul(
          order.id,
          { version: 2, reason: 'TYPING_ERROR' },
          authorId,
        ),
      (order: Sent) =>
        orders.reject(order.id, { version: 2, reason: 'No' }, supplierId),
      (order: Sent) =>
        orders.dispatch(
          order.id,
          { version: 2, lines: [lot(order.ids[0], { lotNumber: 'OTHER' })] },
          supplierId,
        ),
    ];
    for (const rival of rivals)
      for (let round = 0; round < 5; round += 1) {
        const order = await sentOrder();
        const dispatch = () =>
          orders.dispatch(
            order.id,
            { version: 2, lines: [lot(order.ids[0])] },
            supplierId,
          );
        const attempts =
          round % 2 ? [dispatch(), rival(order)] : [rival(order), dispatch()];

        const results = await Promise.allSettled(attempts);

        expect(
          results.filter((result) => result.status === 'fulfilled'),
        ).toHaveLength(1);
        const after = await stored(order.id);
        expect(after.version).toBe(3);
        expect(after.dispatchLines).toHaveLength(
          after.status.endsWith('DISPATCHED') ? 1 : 0,
        );
      }
  });

  it('adds to one batch when orders bring the same new lot at once', async () => {
    const first = await sentOrder([5]);
    const ids = [first.id];
    for (let at = 0; at < 5; at += 1) {
      const { id } = await orders.create(
        {
          eventId: randomUUID(),
          reason: 'MONTHLY',
          warehouseId: first.warehouseId,
          articleKind: 'MEDICATION',
          priority: 'NORMAL',
          lines: [{ medicationId: first.ids[0], quantity: 5 }],
        },
        authorId,
      );
      await orders.submit(id, { version: 1 }, authorId);
      ids.push(id);
    }
    for (const id of ids)
      await orders.dispatch(
        id,
        { version: 2, lines: [lot(first.ids[0])] },
        supplierId,
      );

    await Promise.all(ids.map((id) => orders.receive(id, receipt(), authorId)));

    expect(await stock(first.warehouseId)).toEqual(['L1:30']);
  });
});
