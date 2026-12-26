import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { addDays, chileDay } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';
import { lockArticles } from '../pharmacy/lots';
import { oneItemDispatches } from '../../testing/one-item-dispatch.fixture';
import { PrescriptionsService } from '../prescriptions/prescriptions.service';
import { ReceptionsService } from '../receptions/receptions.service';
import { WarehousesService } from '../warehouses/warehouses.service';
import type { CreateMovementDto } from './create-movement.dto';
import { MovementsService } from './movements.service';

// Opt-in like receptions.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('movements against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  const recorderId = randomUUID();
  let encounterId: string;
  let n = 0;
  let prisma: PrismaService;
  let movements: MovementsService;
  let receptions: ReceptionsService;
  let warehouses: WarehousesService;
  let prescriptions: PrescriptionsService;
  let dispatches: ReturnType<typeof oneItemDispatches>;

  const refusal = (status: number, code: string) => ({
    status,
    response: { code },
  });
  const badField = (field: string) => ({
    status: 400,
    response: { details: [{ field }] },
  });
  const dayFromToday = (days: number) =>
    addDays(new Date(`${chileDay(new Date())}T00:00:00.000Z`), days);

  const warehouse = async (
    data: { storageOnly?: boolean; isActive?: boolean } = {},
  ) => {
    n += 1;
    return (
      await prisma.warehouse.create({
        data: {
          code: `M${run}-${n}`.toUpperCase(),
          name: `Warehouse ${n}`,
          ...data,
        },
      })
    ).id;
  };
  const article = async (
    state: { kind?: 'MEDICATION' | 'SUPPLY'; name?: string } = {},
  ) => {
    n += 1;
    return (
      await prisma.medication.create({
        data: {
          code: `MV-${run}-${n}`,
          name: `Article ${n}`,
          activePrinciple: 'Test',
          ...state,
        },
      })
    ).id;
  };
  /** A lot of `stock` units; 2040 unless it says otherwise. */
  const lot = async (
    medicationId: string,
    warehouseId: string,
    stock: number,
    over: { lotNumber?: string; expirationDate?: string; id?: string } = {},
  ) => {
    n += 1;
    return (
      await prisma.batch.create({
        data: {
          ...(over.id ? { id: over.id } : {}),
          medicationId,
          warehouseId,
          lotNumber: over.lotNumber ?? `LOT-${run}-${n}`,
          expirationDate: new Date(
            `${over.expirationDate ?? '2040-01-01'}T00:00:00.000Z`,
          ),
          stock,
        },
      })
    ).id;
  };
  const waste = (
    originWarehouseId: string,
    lines: CreateMovementDto['lines'],
    over: Partial<CreateMovementDto> = {},
  ): CreateMovementDto => ({
    eventId: randomUUID(),
    type: 'WASTE',
    reason: 'DAMAGED',
    originWarehouseId,
    lines,
    ...over,
  });
  const transfer = (
    originWarehouseId: string,
    destinationWarehouseId: string,
    lines: CreateMovementDto['lines'],
    over: Partial<CreateMovementDto> = {},
  ): CreateMovementDto => ({
    eventId: randomUUID(),
    type: 'TRANSFER',
    originWarehouseId,
    destinationWarehouseId,
    lines,
    ...over,
  });
  const record = (dto: CreateMovementDto) => movements.record(dto, recorderId);
  const stockOf = async (id: string) =>
    (await prisma.batch.findUniqueOrThrow({ where: { id } })).stock;
  const batchesIn = (medicationId: string, warehouseId: string) =>
    prisma.batch.findMany({
      where: { medicationId, warehouseId },
      orderBy: { id: 'asc' },
    });
  /** Expects `dto` to be refused like `expected`, writing nothing. */
  const refused = async (
    dto: CreateMovementDto,
    expected: Record<string, unknown>,
  ) => {
    const before = await prisma.batch.findMany({ orderBy: { id: 'asc' } });
    const count = await prisma.stockMovement.count();
    await expect(record(dto)).rejects.toMatchObject(expected);
    expect(await prisma.stockMovement.count()).toBe(count);
    expect(await prisma.batch.findMany({ orderBy: { id: 'asc' } })).toEqual(
      before,
    );
  };
  const hold = async (
    work: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ) => {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let ready!: () => void;
    const holding = new Promise<void>((resolve) => (ready = resolve));
    const done = prisma.$transaction(async (tx) => {
      await work(tx);
      ready();
      await released;
    });
    await holding;
    return { release, done };
  };
  const finishesWithin = async (attempt: Promise<unknown>, ms: number) => {
    let finished = false;
    const mark = () => {
      finished = true;
    };
    attempt.then(mark, mark);
    await delay(ms);
    return finished;
  };
  const prescribe = async (medicationId: string, quantity: number) => {
    const created = await prescriptions.prescribe(
      patientId,
      { encounterId, items: [{ medicationId, quantity }] },
      recorderId,
    );
    return { prescriptionId: created.id, itemId: created.items[0].id };
  };

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `mv-${run}`);
    await prisma.$connect();
    movements = new MovementsService(prisma);
    receptions = new ReceptionsService(prisma);
    warehouses = new WarehousesService(prisma);
    prescriptions = new PrescriptionsService(prisma);
    dispatches = oneItemDispatches(prisma);
    await prisma.user.create({
      data: {
        id: recorderId,
        username: `mv${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `mv-${run}`,
        firstName: 'Movement',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId: professionalIdOf(`mv-${run}`),
          date: new Date('2035-03-01T10:00:00Z'),
          status: 'IN_PROGRESS',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('taking stock out', () => {
    it('lowers the lots and records what left, by whom and why', async () => {
      const w = await warehouse();
      const b = await article({ name: 'B article' });
      const a = await article({ name: 'A article' });
      const lotB = await lot(b, w, 10, { lotNumber: 'LB' });
      const lotA = await lot(a, w, 5, { expirationDate: '2041-06-30' });
      const dto = waste(
        w,
        [
          { batchId: lotB, quantity: 4 },
          { batchId: lotA, quantity: 5 },
        ],
        { note: '  Caja rota  ' },
      );

      const recorded = await record(dto);

      expect(recorded).toMatchObject({
        eventId: dto.eventId,
        type: 'WASTE',
        reason: 'DAMAGED',
        origin: { id: w },
        destination: null,
        destinationName: null,
        note: 'Caja rota',
        recordedById: recorderId,
        // Who recorded it, as the printed movement says it.
        recordedBy: { id: recorderId, username: `mv${run}` },
        totalQuantity: 9,
        // By article name.
        lines: [
          {
            batchId: lotA,
            destinationBatchId: null,
            medication: { id: a },
            expirationDate: '2041-06-30',
            quantity: 5,
          },
          { batchId: lotB, lotNumber: 'LB', quantity: 4 },
        ],
      });
      expect(await stockOf(lotA)).toBe(0);
      expect(await stockOf(lotB)).toBe(6);
      expect(await movements.get(recorded.id)).toEqual(recorded);
    });

    it.each(['INTERNAL_UNIT', 'LOAN', 'LOAN_RETURN', 'DONATION'] as const)(
      'records who receives a %s',
      async (type) => {
        const w = await warehouse();
        const id = await lot(await article(), w, 10);

        const recorded = await record({
          eventId: randomUUID(),
          type,
          ...(type === 'INTERNAL_UNIT' ? { reason: 'REGULAR' as const } : {}),
          originWarehouseId: w,
          destinationName: ' Curaciones ',
          lines: [{ batchId: id, quantity: 3 }],
        });

        expect(recorded).toMatchObject({
          type,
          reason: type === 'INTERNAL_UNIT' ? 'REGULAR' : null,
          destination: null,
          destinationName: 'Curaciones',
          note: null,
        });
        expect(await stockOf(id)).toBe(7);
      },
    );

    it('takes a supply, and stock of a warehouse that does not dispense or is off', async () => {
      for (const state of [
        {},
        { storageOnly: true },
        { isActive: false },
      ] as const) {
        const w = await warehouse(state);
        const id = await lot(await article({ kind: 'SUPPLY' }), w, 2);
        await record(waste(w, [{ batchId: id, quantity: 2 }]));
        expect(await stockOf(id)).toBe(0);
      }
    });

    it('numbers movements in increasing order', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 10);
      const one = await record(waste(w, [{ batchId: id, quantity: 1 }]));
      const two = await record(waste(w, [{ batchId: id, quantity: 1 }]));
      expect(two.number).toBeGreaterThan(one.number);
    });
  });

  describe('a transfer', () => {
    it('creates the lot in the destination with its number and expiry', async () => {
      const from = await warehouse();
      const to = await warehouse({ storageOnly: true });
      const id = await article();
      const source = await lot(id, from, 10, {
        lotNumber: 'T-1',
        expirationDate: '2041-02-28',
      });

      const recorded = await record(
        transfer(from, to, [{ batchId: source, quantity: 4 }]),
      );

      const [created, ...others] = await batchesIn(id, to);
      expect(others).toHaveLength(0);
      expect(created).toMatchObject({
        lotNumber: 'T-1',
        expirationDate: new Date('2041-02-28T00:00:00.000Z'),
        stock: 4,
      });
      expect(await stockOf(source)).toBe(6);
      expect(recorded).toMatchObject({
        reason: null,
        origin: { id: from },
        destination: { id: to },
        destinationName: null,
        lines: [{ batchId: source, destinationBatchId: created.id }],
      });
    });

    it('adds to the same lot of the destination, and to no other', async () => {
      const from = await warehouse();
      const to = await warehouse();
      const id = await article();
      const same = { lotNumber: 'S', expirationDate: '2041-01-01' };
      const source = await lot(id, from, 10, same);
      const [first, second] = [randomUUID(), randomUUID()].sort();
      await lot(id, to, 1, { ...same, id: second });
      await lot(id, to, 1, { ...same, id: first });
      const others = [
        await lot(id, to, 1, { ...same, lotNumber: 's' }),
        await lot(id, to, 1, { ...same, expirationDate: '2041-01-02' }),
        await lot(await article(), to, 1, same),
        // The same lot in a third warehouse, even with a lower id.
        await lot(id, await warehouse(), 1, {
          ...same,
          id: `00000000${randomUUID().slice(8)}`,
        }),
      ];

      const recorded = await record(
        transfer(from, to, [{ batchId: source, quantity: 4 }]),
      );

      expect(recorded.lines[0].destinationBatchId).toBe(first);
      expect(await stockOf(first)).toBe(5);
      expect(await stockOf(second)).toBe(1);
      for (const other of others) expect(await stockOf(other)).toBe(1);
    });

    it('joins two halves of a split lot in one new lot', async () => {
      const from = await warehouse();
      const to = await warehouse();
      const id = await article();
      const same = { lotNumber: 'HALF', expirationDate: '2041-01-01' };
      const halves = [
        await lot(id, from, 3, same),
        await lot(id, from, 4, same),
      ];

      const recorded = await record(
        transfer(from, to, [
          { batchId: halves[0], quantity: 3 },
          { batchId: halves[1], quantity: 4 },
        ]),
      );

      const joined = await batchesIn(id, to);
      expect(joined).toHaveLength(1);
      expect(joined[0].stock).toBe(7);
      expect(recorded.lines.map((line) => line.destinationBatchId)).toEqual([
        joined[0].id,
        joined[0].id,
      ]);
    });

    it('refuses a destination that does not exist or is off', async () => {
      const from = await warehouse();
      const id = await lot(await article(), from, 10);
      const lines = [{ batchId: id, quantity: 1 }];
      await refused(
        transfer(from, randomUUID(), lines),
        badField('destinationWarehouseId'),
      );
      await refused(
        transfer(from, await warehouse({ isActive: false }), lines),
        badField('destinationWarehouseId'),
      );
    });

    it('refuses to take a lot of the destination past the stock limit', async () => {
      const from = await warehouse();
      const to = await warehouse();
      const id = await article();
      const same = { lotNumber: 'FULL' };
      const source = await lot(id, from, 10, same);
      const full = await lot(id, to, 999_999_998, same);

      await refused(
        transfer(from, to, [{ batchId: source, quantity: 3 }]),
        refusal(409, 'MOVEMENT_STOCK_LIMIT'),
      );
      // Two lots that end in it count together.
      const half = await lot(id, from, 10, same);
      await refused(
        transfer(from, to, [
          { batchId: source, quantity: 1 },
          { batchId: half, quantity: 2 },
        ]),
        refusal(409, 'MOVEMENT_STOCK_LIMIT'),
      );
      await record(transfer(from, to, [{ batchId: source, quantity: 2 }]));
      expect(await stockOf(full)).toBe(1_000_000_000);
    });
  });

  describe('sending the same event again', () => {
    it('answers the stored movement and moves nothing more', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 10);
      const dto = waste(w, [{ batchId: id, quantity: 6 }]);
      const first = await record(dto);

      expect(await record(dto)).toEqual(first);
      expect(
        await record({ ...dto, eventId: dto.eventId.toUpperCase() }),
      ).toEqual(first);

      expect(await stockOf(id)).toBe(4);
    });

    it('does not check the rules again', async () => {
      const from = await warehouse();
      const to = await warehouse();
      const id = await lot(await article(), from, 5);
      const dto = transfer(from, to, [{ batchId: id, quantity: 5 }]);
      const first = await record(dto);
      await warehouses.update(to, { isActive: false });

      expect(await record(dto)).toEqual(first);
    });

    it('refuses the event with other content', async () => {
      const w = await warehouse();
      const other = await warehouse();
      const id = await article();
      const [x, y] = [await lot(id, w, 50), await lot(id, w, 50)];
      const wasted = waste(w, [{ batchId: x, quantity: 1 }], { note: 'a' });
      const moved = transfer(w, other, [{ batchId: x, quantity: 1 }]);
      const lent: CreateMovementDto = {
        eventId: randomUUID(),
        type: 'LOAN',
        originWarehouseId: w,
        destinationName: 'CESFAM Uno',
        lines: [{ batchId: x, quantity: 1 }],
      };
      for (const dto of [wasted, moved, lent]) await record(dto);

      const mismatch = refusal(409, 'MOVEMENT_EVENT_MISMATCH');
      const changes: [CreateMovementDto, Partial<CreateMovementDto>][] = [
        [wasted, { reason: 'LOST' }],
        [wasted, { note: 'b' }],
        [wasted, { note: undefined }],
        [wasted, { originWarehouseId: other }],
        [wasted, { lines: [{ batchId: x, quantity: 2 }] }],
        [wasted, { lines: [{ batchId: y, quantity: 1 }] }],
        [
          wasted,
          {
            lines: [
              { batchId: x, quantity: 1 },
              { batchId: y, quantity: 1 },
            ],
          },
        ],
        [moved, { destinationWarehouseId: await warehouse() }],
        [lent, { type: 'DONATION' }],
        [lent, { destinationName: 'CESFAM Dos' }],
      ];
      for (const [dto, change] of changes)
        await refused({ ...dto, ...change }, mismatch);
    });

    it('is the same event whatever the order of its lines', async () => {
      const w = await warehouse();
      const id = await article();
      const lines = [
        { batchId: await lot(id, w, 5), quantity: 1 },
        { batchId: await lot(id, w, 5), quantity: 2 },
      ];
      const dto = waste(w, lines);
      const first = await record(dto);
      expect(await record({ ...dto, lines: [...lines].reverse() })).toEqual(
        first,
      );
    });

    it('moves once when the same event arrives at the same time', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 10);
      const dto = waste(w, [{ batchId: id, quantity: 3 }]);
      const answers = await Promise.all(
        Array.from({ length: 5 }, () => record(dto)),
      );
      expect(new Set(answers.map((answer) => answer.id)).size).toBe(1);
      expect(await stockOf(id)).toBe(7);
    });
  });

  describe('the two writings of an event', () => {
    it('are one movement when they arrive together', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 10);
      const dto = waste(w, [{ batchId: id, quantity: 3 }]);
      // The lot is held, so neither can finish before both started.
      const holder = await hold(
        (tx) =>
          tx.$queryRaw`SELECT "id" FROM "Batch" WHERE "id" = ${id} FOR UPDATE`,
      );
      const both = Promise.all([
        record(dto),
        record({ ...dto, eventId: dto.eventId.toUpperCase() }),
      ]);
      // Settled only after the release; awaited below, failures included.
      both.catch(() => undefined);
      expect(await finishesWithin(both, 400)).toBe(false);
      holder.release();
      await holder.done;

      const [one, two] = await both;
      expect(two).toEqual(one);
      expect(await stockOf(id)).toBe(7);
    });
  });

  describe('what cannot leave', () => {
    it('refuses an unknown lot and one of another warehouse', async () => {
      const w = await warehouse();
      const id = await article();
      const here = await lot(id, w, 5);
      const elsewhere = await lot(id, await warehouse(), 5);
      for (const batchId of [randomUUID(), elsewhere])
        await refused(
          waste(w, [
            { batchId: here, quantity: 1 },
            { batchId, quantity: 1 },
          ]),
          badField('lines.1.batchId'),
        );
    });

    it('refuses more units than the lot has, and writes no other line', async () => {
      const w = await warehouse();
      const id = await article();
      const enough = await lot(id, w, 5);
      const short = await lot(id, w, 2);
      await refused(
        waste(w, [
          { batchId: enough, quantity: 5 },
          { batchId: short, quantity: 3 },
        ]),
        refusal(409, 'MOVEMENT_STOCK_SHORT'),
      );
    });

    it('lets an expired lot leave only as a waste or a transfer', async () => {
      const w = await warehouse();
      const to = await warehouse();
      const id = await article();
      const expired = await lot(id, w, 9, { expirationDate: dayFromToday(-1) });
      const lines = [{ batchId: expired, quantity: 1 }];
      for (const type of [
        'INTERNAL_UNIT',
        'LOAN',
        'LOAN_RETURN',
        'DONATION',
      ] as const)
        await refused(
          {
            eventId: randomUUID(),
            type,
            ...(type === 'INTERNAL_UNIT' ? { reason: 'REGULAR' as const } : {}),
            originWarehouseId: w,
            destinationName: 'Curaciones',
            lines,
          },
          badField('lines.0.batchId'),
        );

      await record(waste(w, lines, { reason: 'EXPIRED' }));
      await record(transfer(w, to, lines));
      expect(await stockOf(expired)).toBe(7);

      // Its last day still counts.
      const today = await lot(id, w, 1, { expirationDate: dayFromToday(0) });
      await record({
        eventId: randomUUID(),
        type: 'LOAN',
        originWarehouseId: w,
        destinationName: 'CESFAM',
        lines: [{ batchId: today, quantity: 1 }],
      });
      expect(await stockOf(today)).toBe(0);
    });

    it('lets a lot whose stored expiry is not a day leave only as a waste or a transfer', async () => {
      const w = await warehouse();
      const id = await article();
      const odd = await lot(id, w, 5);
      await prisma.batch.update({
        where: { id: odd },
        data: { expirationDate: new Date('2040-01-01T05:00:00.000Z') },
      });
      await refused(
        {
          eventId: randomUUID(),
          type: 'DONATION',
          originWarehouseId: w,
          destinationName: 'CESFAM',
          lines: [{ batchId: odd, quantity: 1 }],
        },
        badField('lines.0.batchId'),
      );
      await record(waste(w, [{ batchId: odd, quantity: 5 }]));
      expect(await stockOf(odd)).toBe(0);
    });

    it('keeps what issued prescriptions hold reserved', async () => {
      const w = await warehouse();
      const id = await article();
      const [one, two] = [await lot(id, w, 6), await lot(id, w, 6)];
      await prescribe(id, 7);

      const reserved = refusal(409, 'MOVEMENT_STOCK_RESERVED');
      await refused(waste(w, [{ batchId: one, quantity: 6 }]), reserved);
      // Counted by article, not by lot: neither line alone is too much.
      await refused(
        waste(w, [
          { batchId: one, quantity: 3 },
          { batchId: two, quantity: 3 },
        ]),
        reserved,
      );
      await refused(
        transfer(w, await warehouse({ storageOnly: true }), [
          { batchId: one, quantity: 6 },
        ]),
        reserved,
      );
      // Down to exactly what is reserved.
      await record(waste(w, [{ batchId: one, quantity: 5 }]));
      expect(await stockOf(one)).toBe(1);
    });

    it('moves reserved units between warehouses that dispense', async () => {
      const from = await warehouse();
      const to = await warehouse();
      const id = await article();
      const source = await lot(id, from, 5);
      const target = await prescribe(id, 5);

      await record(transfer(from, to, [{ batchId: source, quantity: 5 }]));

      const delivery = await dispatches.request({
        ...target,
        quantity: 5,
        warehouseId: to,
      });
      await dispatches.send(delivery);
      expect(
        await prisma.prescriptionDispensingAllocation.count({
          where: { dispensingId: delivery.eventId },
        }),
      ).toBe(1);
      expect((await batchesIn(id, to))[0].stock).toBe(0);
    });

    it('is not blocked by stock that promises nothing, even when more is reserved than left', async () => {
      const w = await warehouse();
      const storage = await warehouse({ storageOnly: true });
      const id = await article();
      const good = await lot(id, w, 5);
      const expired = await lot(id, w, 4, { expirationDate: dayFromToday(-1) });
      const stored = await lot(id, storage, 4);
      await prescribe(id, 5);
      // As if the reserved lot had expired: more is reserved than deliverable.
      await prisma.batch.update({ where: { id: good }, data: { stock: 2 } });

      await record(waste(w, [{ batchId: expired, quantity: 4 }]));
      await record(waste(storage, [{ batchId: stored, quantity: 1 }]));
      // Bringing stock to where it can be delivered only helps.
      await record(transfer(storage, w, [{ batchId: stored, quantity: 3 }]));
      expect(await stockOf(stored)).toBe(0);
      await refused(
        waste(w, [{ batchId: good, quantity: 1 }]),
        refusal(409, 'MOVEMENT_STOCK_RESERVED'),
      );
    });
  });

  describe('at the same time as other work', () => {
    it('never takes the same units twice', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 10);
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, () =>
          record(waste(w, [{ batchId: id, quantity: 3 }])),
        ),
      );
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
      for (const result of results)
        if (result.status === 'rejected')
          expect(result.reason).toMatchObject(
            refusal(409, 'MOVEMENT_STOCK_SHORT'),
          );
      expect(await stockOf(id)).toBe(1);
    });

    it('sees a reservation made while it waited', async () => {
      const w = await warehouse();
      const id = await article();
      const only = await lot(id, w, 5);
      const { itemId } = await prescribe(id, 1);
      const other = await hold(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Batch" WHERE "id" = ${only} FOR UPDATE`;
        await tx.prescriptionItem.update({
          where: { id: itemId },
          data: { quantity: 5, reservedQuantity: 5 },
        });
      });
      const attempt = record(waste(w, [{ batchId: only, quantity: 4 }]));
      const outcome = expect(attempt).rejects.toMatchObject(
        refusal(409, 'MOVEMENT_STOCK_RESERVED'),
      );
      expect(await finishesWithin(attempt, 400)).toBe(false);
      other.release();
      await other.done;
      await outcome;
    });

    it('does not take what a delivery in flight is taking', async () => {
      for (let round = 0; round < 6; round += 1) {
        const w = await warehouse();
        const id = await article();
        const only = await lot(id, w, 10);
        const target = await prescribe(id, 6);
        const [delivery, moved] = await Promise.allSettled([
          dispatches.deliver({ ...target, quantity: 6, warehouseId: w }),
          record(waste(w, [{ batchId: only, quantity: 4 }])),
        ]);
        expect([delivery.status, moved.status]).toEqual([
          'fulfilled',
          'fulfilled',
        ]);
        expect(await stockOf(only)).toBe(0);
      }
    });

    it('lets a prescription that waited for a transfer find the lot where it went, and refuses a delivery of the lot that left', async () => {
      const from = await warehouse();
      const to = await warehouse();
      const id = await article();
      const source = await lot(id, from, 10, { lotNumber: 'GONE' });
      const target = await prescribe(id, 4);
      const delivery = await dispatches.request({
        ...target,
        quantity: 4,
        warehouseId: from,
      });
      // A transfer of the whole lot that has not committed yet.
      const moving = await hold(async (tx) => {
        await lockArticles(tx, [id]);
        await tx.batch.update({ where: { id: source }, data: { stock: 0 } });
        await tx.batch.create({
          data: {
            medicationId: id,
            warehouseId: to,
            lotNumber: 'GONE',
            expirationDate: new Date('2040-01-01T00:00:00.000Z'),
            stock: 10,
          },
        });
      });
      const attempts = Promise.allSettled([
        prescriptions.prescribe(
          patientId,
          { encounterId, items: [{ medicationId: id, quantity: 6 }] },
          recorderId,
        ),
        dispatches.send(delivery),
      ]);
      expect(await finishesWithin(attempts, 400)).toBe(false);
      moving.release();
      await moving.done;

      const [prescribed, delivered] = await attempts;
      expect(prescribed).toMatchObject({ status: 'fulfilled' });
      expect(delivered).toMatchObject({
        status: 'rejected',
        reason: { response: { code: 'LOT_NOT_AVAILABLE' } },
      });
      const { _sum } = await prisma.prescriptionItem.aggregate({
        where: { medicationId: id },
        _sum: { reservedQuantity: true },
      });
      expect(_sum.reservedQuantity).toBe(10);
      expect((await batchesIn(id, to))[0].stock).toBe(10);
    });

    it('does not deadlock on opposite transfers of the same articles', async () => {
      const [w1, w2] = [await warehouse(), await warehouse()];
      const [a, b] = [await article(), await article()];
      const lots = {
        a1: await lot(a, w1, 100, { lotNumber: 'A' }),
        a2: await lot(a, w2, 100, { lotNumber: 'A' }),
        b1: await lot(b, w1, 100, { lotNumber: 'B' }),
        b2: await lot(b, w2, 100, { lotNumber: 'B' }),
      };
      await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          record(
            i % 2
              ? transfer(w1, w2, [
                  { batchId: lots.a1, quantity: 1 },
                  { batchId: lots.b1, quantity: 1 },
                ])
              : transfer(w2, w1, [
                  { batchId: lots.b2, quantity: 1 },
                  { batchId: lots.a2, quantity: 1 },
                ]),
          ),
        ),
      );
      for (const id of Object.values(lots)) expect(await stockOf(id)).toBe(100);
    });

    it('creates one lot when a transfer and a reception bring the same one', async () => {
      for (let round = 0; round < 6; round += 1) {
        const from = await warehouse();
        const to = await warehouse();
        const id = await article();
        const source = await lot(id, from, 5, { lotNumber: 'BOTH' });
        await Promise.all([
          record(transfer(from, to, [{ batchId: source, quantity: 5 }])),
          receptions.receive(
            {
              eventId: randomUUID(),
              warehouseId: to,
              originType: 'OTHER',
              originName: 'x',
              documentType: 'NONE',
              reason: 'OTHER',
              lines: [
                {
                  medicationId: id,
                  lotNumber: 'BOTH',
                  expirationDate: '2040-01-01',
                  quantity: 2,
                  unitPrice: 0,
                },
              ],
            },
            recorderId,
          ),
        ]);
        const joined = await batchesIn(id, to);
        expect(joined).toHaveLength(1);
        expect(joined[0].stock).toBe(7);
      }
    });

    it('waits for a change of the destination and is refused after it', async () => {
      const from = await warehouse();
      const to = await warehouse();
      const id = await lot(await article(), from, 5);
      const change = await hold((tx) =>
        tx.warehouse.update({ where: { id: to }, data: { isActive: false } }),
      );
      const attempt = record(
        transfer(from, to, [{ batchId: id, quantity: 1 }]),
      );
      const outcome = expect(attempt).rejects.toMatchObject(
        badField('destinationWarehouseId'),
      );
      expect(await finishesWithin(attempt, 400)).toBe(false);
      change.release();
      await change.done;
      await outcome;
      expect(await stockOf(id)).toBe(5);
    });

    it('never leaves less than what is reserved while a warehouse is turned off', async () => {
      for (let round = 0; round < 8; round += 1) {
        const [w1, w2] = [await warehouse(), await warehouse()];
        const id = await article();
        const first = await lot(id, w1, 5);
        await lot(id, w2, 5);
        await prescribe(id, 5);
        // Each alone is fine; together they would leave nothing.
        const results = await Promise.allSettled([
          record(waste(w1, [{ batchId: first, quantity: 5 }])),
          warehouses.update(w2, { isActive: false }),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([
          'fulfilled',
          'rejected',
        ]);
      }
    });
  });

  describe('annulling', () => {
    const annul = (id: string, reason = 'Cargado por error') =>
      movements.annul(id, { reason }, recorderId);
    /** Expects the annulment to be refused like `expected`, writing nothing. */
    const keeps = async (id: string, expected: Record<string, unknown>) => {
      const before = await prisma.batch.findMany({ orderBy: { id: 'asc' } });
      const count = await prisma.stockMovementAnnulment.count();
      await expect(annul(id)).rejects.toMatchObject(expected);
      expect(await prisma.stockMovementAnnulment.count()).toBe(count);
      expect(await prisma.batch.findMany({ orderBy: { id: 'asc' } })).toEqual(
        before,
      );
    };

    it('returns what left to its lots and records why and by whom', async () => {
      const w = await warehouse();
      const x = await article();
      const one = await lot(x, w, 10);
      const two = await lot(await article(), w, 4);
      const recorded = await record(
        waste(w, [
          { batchId: one, quantity: 3 },
          { batchId: two, quantity: 4 },
        ]),
      );
      expect(recorded.annulment).toBeNull();

      const annulled = await annul(recorded.id, '  Se contó mal  ');

      expect(await stockOf(one)).toBe(10);
      expect(await stockOf(two)).toBe(4);
      expect(annulled).toEqual({
        ...recorded,
        annulment: {
          reason: 'Se contó mal',
          annulledById: recorderId,
          createdAt: expect.any(Date),
        },
      });
      expect(await movements.get(recorded.id)).toEqual(annulled);
      const [row] = (await movements.list({ originWarehouseId: w })).items;
      expect(row.annulledAt).toEqual(annulled.annulment?.createdAt);
    });

    it('takes a transfer back from the destination', async () => {
      const [from, to] = [await warehouse(), await warehouse()];
      const x = await article();
      const source = await lot(x, from, 10, { lotNumber: 'BACK' });
      const recorded = await record(
        transfer(from, to, [{ batchId: source, quantity: 6 }]),
      );

      await annul(recorded.id);

      expect(await stockOf(source)).toBe(10);
      expect(await batchesIn(x, to)).toMatchObject([
        { lotNumber: 'BACK', stock: 0 },
      ]);
    });

    it('takes back together what two lots brought to one batch', async () => {
      const [from, to] = [await warehouse(), await warehouse()];
      const x = await article();
      const half = { lotNumber: 'HALF' };
      const one = await lot(x, from, 5, half);
      const two = await lot(x, from, 5, half);
      const recorded = await record(
        transfer(from, to, [
          { batchId: one, quantity: 3 },
          { batchId: two, quantity: 4 },
        ]),
      );
      const [joined] = await batchesIn(x, to);
      // Enough for either line, not for both.
      await prisma.batch.update({
        where: { id: joined.id },
        data: { stock: 6 },
      });
      await keeps(recorded.id, refusal(409, 'MOVEMENT_STOCK_SHORT'));

      await prisma.batch.update({
        where: { id: joined.id },
        data: { stock: 7 },
      });
      await annul(recorded.id);

      expect(await stockOf(joined.id)).toBe(0);
      expect(await stockOf(one)).toBe(5);
      expect(await stockOf(two)).toBe(5);
    });

    it('is refused when the destination no longer has the units', async () => {
      const [from, to] = [await warehouse(), await warehouse()];
      const x = await article();
      const source = await lot(x, from, 10);
      const recorded = await record(
        transfer(from, to, [{ batchId: source, quantity: 5 }]),
      );
      const [moved] = await batchesIn(x, to);
      await record(waste(to, [{ batchId: moved.id, quantity: 3 }]));

      await keeps(recorded.id, refusal(409, 'MOVEMENT_STOCK_SHORT'));
    });

    it('does not leave a reservation without the stock it holds', async () => {
      const [stored, pharmacy] = [
        await warehouse({ storageOnly: true }),
        await warehouse(),
      ];
      const x = await article();
      const source = await lot(x, stored, 10);
      const recorded = await record(
        transfer(stored, pharmacy, [{ batchId: source, quantity: 10 }]),
      );
      await prescribe(x, 4);

      await keeps(recorded.id, refusal(409, 'MOVEMENT_STOCK_RESERVED'));
    });

    it('is free between warehouses that dispense', async () => {
      const [from, to] = [await warehouse(), await warehouse()];
      const x = await article();
      const source = await lot(x, from, 10);
      const recorded = await record(
        transfer(from, to, [{ batchId: source, quantity: 10 }]),
      );
      await prescribe(x, 4);

      await annul(recorded.id);

      expect(await stockOf(source)).toBe(10);
    });

    it('returns an expired lot, whatever the movement was', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 5, {
        expirationDate: '2020-01-01',
      });
      const recorded = await record(waste(w, [{ batchId: id, quantity: 5 }]));

      await annul(recorded.id);

      expect(await stockOf(id)).toBe(5);
    });

    it('refuses to take a lot past the stock limit', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 10);
      const recorded = await record(waste(w, [{ batchId: id, quantity: 10 }]));
      await prisma.batch.update({
        where: { id },
        data: { stock: 1_000_000_000 },
      });

      await keeps(recorded.id, refusal(409, 'MOVEMENT_STOCK_LIMIT'));
    });

    it('leaves exactly what is reserved', async () => {
      const [stored, pharmacy] = [
        await warehouse({ storageOnly: true }),
        await warehouse(),
      ];
      const x = await article();
      const source = await lot(x, stored, 10);
      await lot(x, pharmacy, 4);
      const recorded = await record(
        transfer(stored, pharmacy, [{ batchId: source, quantity: 10 }]),
      );
      await prescribe(x, 4);

      await annul(recorded.id);

      expect(await stockOf(source)).toBe(10);
    });

    it('fills a lot up to the stock limit', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 10);
      const recorded = await record(waste(w, [{ batchId: id, quantity: 10 }]));
      await prisma.batch.update({
        where: { id },
        data: { stock: 999_999_990 },
      });

      await annul(recorded.id);

      expect(await stockOf(id)).toBe(1_000_000_000);
    });

    it('happens once, and needs a movement that exists', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 10);
      const recorded = await record(waste(w, [{ batchId: id, quantity: 4 }]));
      await annul(recorded.id);

      await keeps(recorded.id, refusal(409, 'MOVEMENT_ALREADY_ANNULLED'));
      await keeps(randomUUID(), refusal(404, 'MOVEMENT_NOT_FOUND'));
      expect(await stockOf(id)).toBe(10);
    });

    it('answers the event of an annulled movement without moving again', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 10);
      const dto = waste(w, [{ batchId: id, quantity: 4 }]);
      const recorded = await record(dto);
      const annulled = await annul(recorded.id);

      expect(await record(dto)).toEqual(annulled);
      expect(await stockOf(id)).toBe(10);
    });

    it('happens once when two arrive together', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 10);
      const recorded = await record(waste(w, [{ batchId: id, quantity: 4 }]));
      const holder = await hold(
        (tx) =>
          tx.$queryRaw`SELECT "id" FROM "Batch" WHERE "id" = ${id} FOR UPDATE`,
      );
      const attempts = Promise.allSettled([
        annul(recorded.id),
        annul(recorded.id),
      ]);
      expect(await finishesWithin(attempts, 400)).toBe(false);
      holder.release();
      await holder.done;

      const results = await attempts;
      expect(results.map(({ status }) => status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(
        results.find((result) => result.status === 'rejected'),
      ).toMatchObject({ reason: refusal(409, 'MOVEMENT_ALREADY_ANNULLED') });
      expect(await stockOf(id)).toBe(10);
    });

    it('sees what left the destination while it waited', async () => {
      const [from, to] = [await warehouse(), await warehouse()];
      const x = await article();
      const source = await lot(x, from, 10);
      const recorded = await record(
        transfer(from, to, [{ batchId: source, quantity: 5 }]),
      );
      const [moved] = await batchesIn(x, to);
      const leaving = await hold(async (tx) => {
        await lockArticles(tx, [x]);
        await tx.batch.update({
          where: { id: moved.id },
          data: { stock: 2 },
        });
      });
      const attempt = annul(recorded.id);
      const outcome = expect(attempt).rejects.toMatchObject(
        refusal(409, 'MOVEMENT_STOCK_SHORT'),
      );
      expect(await finishesWithin(attempt, 400)).toBe(false);
      leaving.release();
      await leaving.done;
      await outcome;

      expect(await stockOf(source)).toBe(5);
    });

    it('sees a reservation made while it waited', async () => {
      const [stored, pharmacy] = [
        await warehouse({ storageOnly: true }),
        await warehouse(),
      ];
      const x = await article();
      const source = await lot(x, stored, 10);
      const recorded = await record(
        transfer(stored, pharmacy, [{ batchId: source, quantity: 10 }]),
      );
      const reserving = await hold(async (tx) => {
        await lockArticles(tx, [x]);
        await tx.prescription.create({
          data: {
            patientId,
            encounterId,
            recordedById: recorderId,
            status: 'ISSUED',
            items: {
              create: { medicationId: x, quantity: 4, reservedQuantity: 4 },
            },
          },
        });
      });
      const attempt = annul(recorded.id);
      const outcome = expect(attempt).rejects.toMatchObject(
        refusal(409, 'MOVEMENT_STOCK_RESERVED'),
      );
      expect(await finishesWithin(attempt, 400)).toBe(false);
      reserving.release();
      await reserving.done;
      await outcome;
    });

    it('is stored once and never changes', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 10);
      const recorded = await record(waste(w, [{ batchId: id, quantity: 4 }]));
      await annul(recorded.id);
      const where = { movementId: recorded.id };
      const row = { ...where, reason: 'Otra', annulledById: recorderId };

      await expect(
        prisma.stockMovementAnnulment.update({
          where,
          data: { reason: 'Cambiada' },
        }),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.stockMovementAnnulment.delete({ where }),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.stockMovementAnnulment.create({ data: row }),
      ).rejects.toMatchObject({ code: 'P2002' });
      const other = await record(waste(w, [{ batchId: id, quantity: 1 }]));
      await expect(
        prisma.stockMovementAnnulment.create({
          data: { ...row, movementId: other.id, reason: '   ' },
        }),
      ).rejects.toThrow(/reason_check/);
    });
  });

  describe('what is stored', () => {
    it('lists newest first, 20 per page, and opens each', async () => {
      const w = await warehouse();
      const id = await lot(await article(), w, 100);
      const recorded = [];
      for (let i = 0; i < 21; i += 1)
        recorded.push(
          await record(
            waste(w, [{ batchId: id, quantity: 2 }], { note: `n${i}` }),
          ),
        );

      const page = await movements.list({ originWarehouseId: w });

      expect(page.meta).toMatchObject({ page: 1, pageSize: 20, total: 21 });
      expect(page.items.map((row) => row.id)).toEqual(
        recorded
          .slice(1)
          .reverse()
          .map((row) => row.id),
      );
      expect(page.items[0]).toEqual({
        id: recorded[20].id,
        number: recorded[20].number,
        createdAt: recorded[20].createdAt,
        type: 'WASTE',
        reason: 'DAMAGED',
        origin: recorded[20].origin,
        destination: null,
        destinationName: null,
        lineCount: 1,
        totalQuantity: 2,
        annulledAt: null,
      });
      const last = await movements.list({ originWarehouseId: w, page: 2 });
      expect(last.items.map((row) => row.id)).toEqual([recorded[0].id]);
      await expect(movements.get(randomUUID())).rejects.toMatchObject(
        refusal(404, 'MOVEMENT_NOT_FOUND'),
      );
    });

    it('filters by type, origin, destination and article, together', async () => {
      const [from, to] = [await warehouse(), await warehouse()];
      const [x, y] = [await article(), await article()];
      const [lotX, lotY] = [await lot(x, from, 50), await lot(y, from, 50)];
      const wasted = await record(
        waste(from, [{ batchId: lotX, quantity: 1 }]),
      );
      const moved = await record(
        transfer(from, to, [
          { batchId: lotX, quantity: 1 },
          { batchId: lotY, quantity: 1 },
        ]),
      );
      const ids = async (query: Parameters<typeof movements.list>[0]) =>
        (await movements.list(query)).items.map((row) => row.id);

      expect(await ids({ originWarehouseId: from })).toEqual([
        moved.id,
        wasted.id,
      ]);
      expect(await ids({ originWarehouseId: to })).toEqual([]);
      expect(await ids({ destinationWarehouseId: to })).toEqual([moved.id]);
      expect(await ids({ medicationId: x })).toEqual([moved.id, wasted.id]);
      // One row, however many lines it has, and all of them are counted.
      const byY = await movements.list({ medicationId: y });
      expect(byY.items).toMatchObject([
        { id: moved.id, lineCount: 2, totalQuantity: 2 },
      ]);
      expect(byY.meta.total).toBe(1);
      expect(await ids({ medicationId: x, type: 'WASTE' })).toEqual([
        wasted.id,
      ]);
      expect(await ids({ medicationId: y, type: 'WASTE' })).toEqual([]);
    });

    it('filters by days of the Chile clock, both included', async () => {
      const w = await warehouse();
      // Winter: midnight in Chile is 04:00 UTC.
      for (const [note, createdAt] of [
        ['before', '2031-07-01T03:59:59.999Z'],
        ['first', '2031-07-01T04:00:00.000Z'],
        ['last', '2031-07-03T03:59:59.999Z'],
        ['after', '2031-07-03T04:00:00.000Z'],
      ])
        await prisma.stockMovement.create({
          data: {
            eventId: randomUUID(),
            type: 'WASTE',
            reason: 'LOST',
            originWarehouseId: w,
            note,
            recordedById: recorderId,
            createdAt: new Date(createdAt),
          },
        });
      const count = async (query: { from?: string; to?: string }) =>
        (await movements.list({ originWarehouseId: w, ...query })).meta.total;

      expect(await count({ from: '2031-07-01', to: '2031-07-02' })).toBe(2);
      expect(await count({ from: '2031-07-02' })).toBe(2);
      expect(await count({ to: '2031-07-01' })).toBe(2);
      expect(await count({ from: '2031-07-03', to: '2031-07-03' })).toBe(1);
      expect(await count({ from: '2031-07-04', to: '2031-07-01' })).toBe(0);
      // Every day the query accepts can be asked for.
      expect(await count({ from: '1000-01-01', to: '2999-12-31' })).toBe(4);
    });

    it('is never edited or deleted, and the database checks the rest', async () => {
      const [w, to] = [await warehouse(), await warehouse()];
      const id = await lot(await article(), w, 10);
      const recorded = await record(waste(w, [{ batchId: id, quantity: 1 }]));

      for (const attempt of [
        prisma.$executeRaw`UPDATE "StockMovement" SET "note" = 'x' WHERE "id" = ${recorded.id}`,
        prisma.$executeRaw`DELETE FROM "StockMovement" WHERE "id" = ${recorded.id}`,
        prisma.$executeRaw`UPDATE "StockMovementLine" SET "quantity" = 9 WHERE "movementId" = ${recorded.id}`,
        prisma.$executeRaw`DELETE FROM "StockMovementLine" WHERE "movementId" = ${recorded.id}`,
      ])
        await expect(attempt).rejects.toThrow(/append-only/);

      const insert = (
        type: string,
        reason: string | null,
        destination: string | null,
        name: string | null,
        over: { eventId?: string; number?: number } = {},
      ) =>
        prisma.$executeRaw`INSERT INTO "StockMovement" ("id","number","eventId","type","reason","originWarehouseId","destinationWarehouseId","destinationName","recordedById")
          VALUES (${randomUUID()}, ${over.number ?? recorded.number + 1_000_000 + (n += 1)}, ${over.eventId ?? randomUUID()}::uuid, ${type}::"StockMovementType", ${reason}::"StockMovementReason", ${w}, ${destination}, ${name}, ${recorderId}::uuid)`;
      for (const [type, reason] of [
        ['WASTE', null],
        ['WASTE', 'REGULAR'],
        ['INTERNAL_UNIT', null],
        ['INTERNAL_UNIT', 'EXPIRED'],
        ['LOAN', 'OTHER'],
      ] as const)
        await expect(
          insert(type, reason, null, type === 'WASTE' ? null : 'Unit'),
        ).rejects.toThrow(/reason_check/);
      for (const [type, reason, destination, name] of [
        ['TRANSFER', null, null, null],
        ['TRANSFER', null, w, null],
        ['TRANSFER', null, to, 'Unit'],
        ['WASTE', 'LOST', to, null],
        ['WASTE', 'LOST', null, 'Unit'],
        ['DONATION', null, null, null],
        ['DONATION', null, to, 'Unit'],
      ] as const)
        await expect(insert(type, reason, destination, name)).rejects.toThrow(
          /destination_check/,
        );
      await expect(
        insert('WASTE', 'LOST', null, null, { eventId: recorded.eventId }),
      ).rejects.toThrow(/23505/);
      await expect(
        insert('WASTE', 'LOST', null, null, { number: recorded.number }),
      ).rejects.toThrow(/23505/);
      for (const [quantity, destinationBatchId] of [
        [0, null],
        [1, id],
      ] as const)
        await expect(
          prisma.$executeRaw`INSERT INTO "StockMovementLine" ("id","movementId","batchId","destinationBatchId","quantity")
            VALUES (${randomUUID()}, ${recorded.id}, ${id}, ${destinationBatchId}, ${quantity})`,
        ).rejects.toThrow(/quantity_check|destinationBatchId_check/);
      expect(await movements.get(recorded.id)).toEqual(recorded);
    });
  });
});
