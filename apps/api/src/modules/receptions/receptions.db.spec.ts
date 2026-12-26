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
import { oneItemDispatches } from '../../testing/one-item-dispatch.fixture';
import { PrescriptionsService } from '../prescriptions/prescriptions.service';
import {
  DEFAULT_WAREHOUSE_ID,
  WarehousesService,
} from '../warehouses/warehouses.service';
import type { CreateReceptionDto } from './create-reception.dto';
import { ReceptionsService } from './receptions.service';

// Opt-in like warehouses.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('receptions against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  const receiverId = randomUUID();
  let encounterId: string;
  let n = 0;
  let prisma: PrismaService;
  let receptions: ReceptionsService;
  let warehouses: WarehousesService;
  let prescriptions: PrescriptionsService;
  let dispatches: ReturnType<typeof oneItemDispatches>;

  const refusal = (status: number, code: string) => ({
    status,
    response: { code },
  });
  const today = () => chileDay(new Date());
  const dayFromToday = (days: number) =>
    addDays(new Date(`${today()}T00:00:00.000Z`), days);

  /** A warehouse of its own. */
  const warehouse = async (
    data: { storageOnly?: boolean; isActive?: boolean } = {},
  ) => {
    n += 1;
    return (
      await prisma.warehouse.create({
        data: {
          code: `R${run}-${n}`.toUpperCase(),
          name: `Warehouse ${n}`,
          ...data,
        },
      })
    ).id;
  };
  /** An article of its own, without stock. */
  const article = async (
    state: {
      kind?: 'MEDICATION' | 'SUPPLY';
      isActive?: boolean;
      name?: string;
    } = {},
  ) => {
    n += 1;
    return (
      await prisma.medication.create({
        data: {
          code: `RC-${run}-${n}`,
          name: `Article ${n}`,
          activePrinciple: 'Test',
          ...state,
        },
      })
    ).id;
  };
  const line = (
    medicationId: string,
    over: Partial<CreateReceptionDto['lines'][number]> = {},
  ): CreateReceptionDto['lines'][number] => {
    n += 1;
    return {
      medicationId,
      lotNumber: `LOT-${run}-${n}`,
      expirationDate: '2040-01-01',
      quantity: 10,
      unitPrice: 100,
      ...over,
    };
  };
  const input = (
    warehouseId: string,
    lines: CreateReceptionDto['lines'],
    over: Partial<CreateReceptionDto> = {},
  ): CreateReceptionDto => ({
    eventId: randomUUID(),
    warehouseId,
    originType: 'INSTITUTION',
    originName: 'Proveedor Uno',
    documentType: 'INVOICE',
    documentNumber: 'F-100',
    reason: 'PURCHASE',
    lines,
    ...over,
  });
  const batchesOf = (medicationId: string) =>
    prisma.batch.findMany({
      where: { medicationId },
      orderBy: { id: 'asc' },
    });
  const stockIn = async (medicationId: string, warehouseId?: string) =>
    (
      await prisma.batch.aggregate({
        where: { medicationId, ...(warehouseId ? { warehouseId } : {}) },
        _sum: { stock: true },
      })
    )._sum.stock ?? 0;
  const receptionCount = () => prisma.stockReception.count();
  /** Runs `work` in a transaction that stays open until `release` is called. */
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
  /** Starts `attempt` and tells whether it finished by the time `ms` passed. */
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
      receiverId,
    );
    return { prescriptionId: created.id, itemId: created.items[0].id };
  };

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `rc-${run}`);
    await prisma.$connect();
    receptions = new ReceptionsService(prisma);
    warehouses = new WarehousesService(prisma);
    prescriptions = new PrescriptionsService(prisma);
    dispatches = oneItemDispatches(prisma);
    await prisma.user.create({
      data: {
        id: receiverId,
        username: `rc${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `rc-${run}`,
        firstName: 'Reception',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId: professionalIdOf(`rc-${run}`),
          date: new Date('2035-03-01T10:00:00Z'),
          status: 'IN_PROGRESS',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('receiving stock', () => {
    it('adds a lot as a new batch of the warehouse and records the reception', async () => {
      const w = await warehouse();
      const id = await article();
      const data = input(w, [
        line(id, {
          lotNumber: `L-${run}`,
          expirationDate: '2041-06-30',
          quantity: 12,
          unitPrice: 250,
        }),
      ]);

      const received = await receptions.receive(data, receiverId);

      expect(received).toMatchObject({
        eventId: data.eventId,
        warehouse: { id: w },
        originType: 'INSTITUTION',
        originName: 'Proveedor Uno',
        originRut: null,
        documentType: 'INVOICE',
        documentNumber: 'F-100',
        reason: 'PURCHASE',
        receivedById: receiverId,
        // Who received it, as the printed reception says it.
        receivedBy: { id: receiverId, username: `rc${run}` },
        totalPrice: 3000,
        lines: [
          {
            medication: { id, kind: 'MEDICATION' },
            lotNumber: `L-${run}`,
            expirationDate: '2041-06-30',
            quantity: 12,
            unitPrice: 250,
          },
        ],
      });
      expect(received.number).toBeGreaterThan(0);
      expect(await batchesOf(id)).toMatchObject([
        {
          warehouseId: w,
          lotNumber: `L-${run}`,
          stock: 12,
          expirationDate: new Date('2041-06-30T00:00:00Z'),
        },
      ]);
      expect((await batchesOf(id))[0].id).toBe(received.lines[0].batchId);
    });

    it('adds to the existing batch when article, warehouse, lot and expiry match', async () => {
      const w = await warehouse();
      const id = await article();
      const first = line(id, { quantity: 10 });
      await receptions.receive(input(w, [first]), receiverId);

      const second = await receptions.receive(
        input(w, [{ ...first, quantity: 5, unitPrice: 300 }], {
          documentNumber: 'F-101',
        }),
        receiverId,
      );

      const batches = await batchesOf(id);
      expect(batches).toHaveLength(1);
      expect(batches[0].stock).toBe(15);
      expect(second.lines[0].batchId).toBe(batches[0].id);
    });

    it.each([
      ['another lot', { lotNumber: 'OTHER' }],
      ['another expiry', { expirationDate: '2041-01-01' }],
    ])('makes a new batch for %s', async (_label, over) => {
      const w = await warehouse();
      const id = await article();
      const first = line(id);
      await receptions.receive(input(w, [first]), receiverId);

      await receptions.receive(input(w, [{ ...first, ...over }]), receiverId);

      expect(await batchesOf(id)).toHaveLength(2);
      expect(await stockIn(id)).toBe(20);
    });

    it('adds to the batch with the lowest id when a lot was split', async () => {
      const w = await warehouse();
      const id = await article();
      const split = {
        medicationId: id,
        warehouseId: w,
        lotNumber: 'SPLIT',
        expirationDate: new Date('2040-01-01T00:00:00Z'),
        stock: 1,
      };
      // Written highest first, so the order rows come back in is not the answer.
      await prisma.batch.create({ data: { id: `zz-${run}`, ...split } });
      await prisma.batch.create({ data: { id: `aa-${run}`, ...split } });

      const received = await receptions.receive(
        input(w, [line(id, { lotNumber: 'SPLIT' })]),
        receiverId,
      );

      expect(received.lines[0].batchId).toBe(`aa-${run}`);
    });

    it('keeps the same lot of two articles apart', async () => {
      const w = await warehouse();
      const first = await article();
      const second = await article();
      const lot = { lotNumber: 'SHARED', quantity: 3 };
      await receptions.receive(input(w, [line(first, lot)]), receiverId);

      await receptions.receive(
        input(w, [line(first, lot), line(second, lot)]),
        receiverId,
      );

      expect(await stockIn(first)).toBe(6);
      expect(await stockIn(second)).toBe(3);
    });

    it('shows the lines by article name, whatever their codes', async () => {
      const w = await warehouse();
      const later = await article({ name: 'Zinc' });
      const sooner = await article({ name: 'Alcohol' });

      const received = await receptions.receive(
        input(w, [line(later), line(sooner, { unitPrice: 0 })]),
        receiverId,
      );

      expect(received.lines.map(({ medication }) => medication.name)).toEqual([
        'Alcohol',
        'Zinc',
      ]);
    });

    it('keeps the same lot in another warehouse apart', async () => {
      const w1 = await warehouse();
      const w2 = await warehouse();
      const id = await article();
      const first = line(id);
      await receptions.receive(input(w1, [first]), receiverId);

      await receptions.receive(input(w2, [first]), receiverId);

      expect(await batchesOf(id)).toHaveLength(2);
      expect(await stockIn(id, w1)).toBe(10);
      expect(await stockIn(id, w2)).toBe(10);
    });

    it('receives several articles in one reception and totals their price', async () => {
      const w = await warehouse();
      const a = await article();
      const b = await article({ kind: 'SUPPLY' });

      const received = await receptions.receive(
        input(
          w,
          [
            line(a, { quantity: 3, unitPrice: 1000 }),
            line(b, { quantity: 4, unitPrice: 50 }),
          ],
          { documentType: 'NONE', documentNumber: undefined },
        ),
        receiverId,
      );

      expect(received.lines).toHaveLength(2);
      expect(received.totalPrice).toBe(3 * 1000 + 4 * 50);
      expect(received).toMatchObject({
        documentType: 'NONE',
        documentNumber: null,
      });
      expect(await stockIn(a)).toBe(3);
      expect(await stockIn(b)).toBe(4);
    });

    it('numbers receptions in increasing order', async () => {
      const w = await warehouse();
      const id = await article();

      const first = await receptions.receive(input(w, [line(id)]), receiverId);
      const second = await receptions.receive(input(w, [line(id)]), receiverId);

      expect(second.number).toBeGreaterThan(first.number);
    });

    it('stores the optional origin RUT, and trims what it stores', async () => {
      const w = await warehouse();
      const id = await article();

      const received = await receptions.receive(
        input(w, [line(id, { lotNumber: '  L1  ' })], {
          originName: '  Proveedor Dos ',
          originRut: ' 76.123.456-7 ',
          documentNumber: ' F-7 ',
        }),
        receiverId,
      );

      expect(received).toMatchObject({
        originName: 'Proveedor Dos',
        originRut: '76.123.456-7',
        documentNumber: 'F-7',
        lines: [{ lotNumber: 'L1' }],
      });
    });

    it('keeps a storage-only warehouse from dispensing what it received', async () => {
      const storage = await warehouse({ storageOnly: true });
      const id = await article();
      await receptions.receive(input(storage, [line(id)]), receiverId);

      expect(await stockIn(id, storage)).toBe(10);
      expect((await prescriptions.depleted()).map(({ id }) => id)).toContain(
        id,
      );
    });

    it('lets what was received be prescribed and dispensed', async () => {
      const id = await article();
      await receptions.receive(
        input(DEFAULT_WAREHOUSE_ID, [line(id, { quantity: 8 })]),
        receiverId,
      );

      const { prescriptionId, itemId } = await prescribe(id, 5);
      await dispatches.deliver({ prescriptionId, itemId, quantity: 5 });

      expect(await stockIn(id)).toBe(3);
    });

    it('accepts an expiry of today and receives a supply', async () => {
      const w = await warehouse();
      const supply = await article({ kind: 'SUPPLY' });

      await receptions.receive(
        input(w, [line(supply, { expirationDate: today() })]),
        receiverId,
      );

      expect(await stockIn(supply)).toBe(10);
    });
  });

  describe('sending the same event again', () => {
    it('answers the stored reception and receives nothing more', async () => {
      const w = await warehouse();
      const id = await article();
      const data = input(w, [line(id)]);
      const first = await receptions.receive(data, receiverId);
      const before = await receptionCount();

      const again = await receptions.receive(data, receiverId);

      expect(again).toEqual(first);
      expect(await receptionCount()).toBe(before);
      expect(await stockIn(id)).toBe(10);
    });

    it('matches an event id written in upper case', async () => {
      const w = await warehouse();
      const id = await article();
      const data = input(w, [line(id)]);
      const first = await receptions.receive(data, receiverId);

      const again = await receptions.receive(
        { ...data, eventId: data.eventId.toUpperCase() },
        receiverId,
      );

      expect(again.id).toBe(first.id);
      expect(await stockIn(id)).toBe(10);
    });

    it('does not check the rules again, so it still answers after the world changed', async () => {
      const w = await warehouse();
      const id = await article();
      const data = input(w, [line(id)]);
      const first = await receptions.receive(data, receiverId);
      await prisma.medication.update({
        where: { id },
        data: { isActive: false },
      });
      await prisma.warehouse.update({
        where: { id: w },
        data: { isActive: false },
      });

      expect((await receptions.receive(data, receiverId)).id).toBe(first.id);
    });

    it.each<
      [
        string,
        (
          data: CreateReceptionDto,
          other: string,
        ) => Partial<CreateReceptionDto>,
      ]
    >([
      [
        'another quantity',
        (data) => ({ lines: [{ ...data.lines[0], quantity: 11 }] }),
      ],
      [
        'another price',
        (data) => ({ lines: [{ ...data.lines[0], unitPrice: 101 }] }),
      ],
      [
        'another lot',
        (data) => ({ lines: [{ ...data.lines[0], lotNumber: 'X' }] }),
      ],
      [
        'another expiry',
        (data) => ({
          lines: [{ ...data.lines[0], expirationDate: '2041-01-01' }],
        }),
      ],
      [
        'an extra line',
        (data, other) => ({ lines: [...data.lines, line(other)] }),
      ],
      ['no such line', (data) => ({ lines: [data.lines[0]].slice(1) })],
      ['another warehouse', () => ({ warehouseId: DEFAULT_WAREHOUSE_ID })],
      ['another origin', () => ({ originName: 'Otro' })],
      ['another document', () => ({ documentNumber: 'F-999' })],
      ['another reason', () => ({ reason: 'DONATION' })],
      ['another origin type', () => ({ originType: 'OTHER' })],
      ['another origin RUT', () => ({ originRut: '76.123.456-7' })],
      ['another document type', () => ({ documentType: 'RECEIPT' })],
      [
        'another article',
        (data, other) => ({
          lines: [{ ...data.lines[0], medicationId: other }],
        }),
      ],
    ])('refuses it with %s and changes nothing', async (_label, change) => {
      const w = await warehouse();
      const id = await article();
      const other = await article();
      const data = input(w, [line(id)]);
      await receptions.receive(data, receiverId);
      const before = await receptionCount();

      const request = { ...data, ...change(data, other) };
      await expect(
        receptions.receive(request as CreateReceptionDto, receiverId),
      ).rejects.toMatchObject(refusal(409, 'RECEPTION_EVENT_MISMATCH'));

      expect(await receptionCount()).toBe(before);
      expect(await stockIn(id)).toBe(10);
      expect(await stockIn(other)).toBe(0);
    });

    it('receives once when the same event arrives at the same time', async () => {
      const w = await warehouse();
      const id = await article();
      const data = input(w, [line(id)]);

      const results = await Promise.all(
        Array.from({ length: 6 }, () => receptions.receive(data, receiverId)),
      );

      expect(
        new Set(results.map(({ id: receptionId }) => receptionId)).size,
      ).toBe(1);
      expect(
        await prisma.stockReception.count({ where: { eventId: data.eventId } }),
      ).toBe(1);
      expect(await stockIn(id)).toBe(10);
    });

    it('is one event when its two writings arrive together', async () => {
      const w = await warehouse();
      const id = await article();
      const data = input(w, [line(id)]);
      // The warehouse row is held, so neither can finish before both started.
      const holder = await hold((tx) =>
        tx.warehouse.update({ where: { id: w }, data: { name: 'Held' } }),
      );

      const both = Promise.all([
        receptions.receive(data, receiverId),
        receptions.receive(
          { ...data, eventId: data.eventId.toUpperCase() },
          receiverId,
        ),
      ]);
      // Settled only after the release; awaited below, failures included.
      const outcome = both.then(
        (results) => new Set(results.map(({ id: found }) => found)).size,
      );
      await delay(400);
      holder.release();
      await holder.done;

      await expect(outcome).resolves.toBe(1);
      expect(await stockIn(id)).toBe(10);
    });
  });

  describe('the rules of a reception', () => {
    const rejected = async (
      data: CreateReceptionDto,
      watched: string[],
      expected: Record<string, unknown> = { status: 400 },
    ) => {
      const before = await receptionCount();
      await expect(receptions.receive(data, receiverId)).rejects.toMatchObject(
        expected,
      );
      expect(await receptionCount()).toBe(before);
      for (const id of watched) expect(await batchesOf(id)).toHaveLength(0);
    };
    const messageOf = (error: unknown) =>
      (error as { response: { message: string[] } }).response.message.join(' ');

    it('refuses a warehouse that does not exist and one that is inactive', async () => {
      const id = await article();
      const inactive = await warehouse({ isActive: false });

      await rejected(input(randomUUID(), [line(id)]), [id]);
      await rejected(input(inactive, [line(id)]), [id]);
      expect(
        await receptions
          .receive(input(inactive, [line(id)]), receiverId)
          .catch(messageOf),
      ).toContain('not active');
    });

    it('refuses an article that does not exist and one that is inactive', async () => {
      const w = await warehouse();
      const inactive = await article({ isActive: false });

      await rejected(input(w, [line(randomUUID())]), []);
      await rejected(input(w, [line(inactive)]), [inactive]);
    });

    it('refuses a lot that expired yesterday, and writes nothing of the other lines', async () => {
      const w = await warehouse();
      const fine = await article();
      const stale = await article();

      await rejected(
        input(w, [
          line(fine),
          line(stale, { expirationDate: dayFromToday(-1) }),
        ]),
        [fine, stale],
      );
    });

    it('writes nothing when a later line is refused', async () => {
      const w = await warehouse();
      const fine = await article();
      const inactive = await article({ isActive: false });

      await rejected(input(w, [line(fine), line(inactive)]), [fine]);
    });

    it('refuses to take a batch past the stock limit', async () => {
      const w = await warehouse();
      const id = await article();
      const full = await prisma.batch.create({
        data: {
          medicationId: id,
          warehouseId: w,
          lotNumber: 'FULL',
          expirationDate: new Date('2040-01-01T00:00:00Z'),
          stock: 999_999_999,
        },
      });

      await expect(
        receptions.receive(
          input(w, [line(id, { lotNumber: 'FULL', quantity: 5 })]),
          receiverId,
        ),
      ).rejects.toMatchObject(refusal(409, 'RECEPTION_STOCK_LIMIT'));

      expect(
        (await prisma.batch.findUniqueOrThrow({ where: { id: full.id } }))
          .stock,
      ).toBe(999_999_999);

      // The limit itself is still within it.
      await receptions.receive(
        input(w, [line(id, { lotNumber: 'FULL', quantity: 1 })]),
        receiverId,
      );
      expect(await stockIn(id)).toBe(1_000_000_000);
    });
  });

  describe('at the same time as other work', () => {
    it('keeps one batch when two receptions bring the same new lot', async () => {
      for (let round = 0; round < 6; round += 1) {
        const w = await warehouse();
        const id = await article();
        const lot = line(id, { quantity: 3 });

        const [a, b] = await Promise.all([
          receptions.receive(input(w, [lot]), receiverId),
          receptions.receive(input(w, [{ ...lot, quantity: 4 }]), receiverId),
        ]);

        const batches = await batchesOf(id);
        expect(batches).toHaveLength(1);
        expect(batches[0].stock).toBe(7);
        expect(a.lines[0].batchId).toBe(batches[0].id);
        expect(b.lines[0].batchId).toBe(batches[0].id);
      }
    });

    it('does not deadlock when receptions name the same articles in opposite order', async () => {
      const w = await warehouse();
      const first = await article();
      const second = await article();

      await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          receptions.receive(
            input(
              w,
              index % 2
                ? [line(first), line(second)]
                : [line(second), line(first)],
            ),
            receiverId,
          ),
        ),
      );

      expect(await stockIn(first)).toBe(120);
      expect(await stockIn(second)).toBe(120);
    });

    it('does not lose stock to a delivery of the same batch', async () => {
      for (let round = 0; round < 6; round += 1) {
        const id = await article();
        const first = line(id, { quantity: 10 });
        await receptions.receive(
          input(DEFAULT_WAREHOUSE_ID, [first]),
          receiverId,
        );
        const target = await prescribe(id, 6);
        const delivery = await dispatches.request({ ...target, quantity: 6 });

        await Promise.all([
          receptions.receive(
            input(DEFAULT_WAREHOUSE_ID, [{ ...first, quantity: 5 }]),
            receiverId,
          ),
          dispatches.send(delivery),
        ]);

        const taken = await prisma.prescriptionDispensingAllocation.aggregate({
          where: { dispensingId: delivery.eventId },
          _sum: { quantity: true },
        });
        expect(taken._sum.quantity).toBe(6);
        expect(await stockIn(id)).toBe(10 + 5 - 6);
      }
    });

    it('waits for a warehouse change in flight and is refused after it', async () => {
      const w = await warehouse();
      const id = await article();
      const change = await hold((tx) =>
        tx.warehouse.update({ where: { id: w }, data: { isActive: false } }),
      );
      const attempt = receptions.receive(input(w, [line(id)]), receiverId);
      const outcome = expect(attempt).rejects.toMatchObject({ status: 400 });

      expect(await finishesWithin(attempt, 400)).toBe(false);
      change.release();
      await change.done;
      await outcome;

      expect(await batchesOf(id)).toHaveLength(0);
    });

    it('reads the stock of a batch after waiting for whoever holds it', async () => {
      const w = await warehouse();
      const id = await article();
      const first = line(id, { quantity: 10 });
      await receptions.receive(input(w, [first]), receiverId);
      const holder = await hold((tx) =>
        tx.batch.updateMany({
          where: { medicationId: id },
          data: { stock: 999_999_999 },
        }),
      );
      const attempt = receptions.receive(
        input(w, [{ ...first, quantity: 5 }]),
        receiverId,
      );
      const outcome = expect(attempt).rejects.toMatchObject(
        refusal(409, 'RECEPTION_STOCK_LIMIT'),
      );

      expect(await finishesWithin(attempt, 400)).toBe(false);
      holder.release();
      await holder.done;
      await outcome;

      expect(await stockIn(id)).toBe(999_999_999);
    });

    it('is either received before a warehouse is turned off or refused after, never lost', async () => {
      for (let round = 0; round < 12; round += 1) {
        const w = await warehouse();
        const held = await article();
        await prisma.batch.create({
          data: {
            medicationId: held,
            warehouseId: w,
            lotNumber: `H-${round}`,
            expirationDate: new Date('2040-01-01T00:00:00Z'),
            stock: 3,
          },
        });
        const incoming = await article();
        const wait = (round % 6) * 3;

        const [reception, change] = await Promise.allSettled([
          delay(wait).then(() =>
            receptions.receive(input(w, [line(incoming)]), receiverId),
          ),
          warehouses.update(w, { isActive: false }),
        ]);

        expect(change.status).toBe('fulfilled');
        const batches = await batchesOf(incoming);
        if (reception.status === 'fulfilled') expect(batches).toHaveLength(1);
        else {
          expect(reception.reason).toMatchObject({ status: 400 });
          expect(batches).toHaveLength(0);
        }
      }
    });
  });

  describe('what is stored', () => {
    it('can be read back, newest first, and opened', async () => {
      const w = await warehouse();
      const id = await article();
      const first = await receptions.receive(
        input(w, [line(id, { quantity: 2, unitPrice: 10 })]),
        receiverId,
      );
      const second = await receptions.receive(
        input(w, [line(id, { quantity: 3, unitPrice: 20 })], {
          documentNumber: 'F-2',
        }),
        receiverId,
      );

      const page = await receptions.list(1);

      expect(page.items.slice(0, 2).map(({ id: rid }) => rid)).toEqual([
        second.id,
        first.id,
      ]);
      expect(page.items[0]).toMatchObject({
        number: second.number,
        warehouse: { id: w },
        originName: 'Proveedor Uno',
        documentType: 'INVOICE',
        documentNumber: 'F-2',
        reason: 'PURCHASE',
        lineCount: 1,
        totalPrice: 60,
      });
      expect(page.meta).toMatchObject({ page: 1, pageSize: 20 });
      expect(page.meta.total).toBeGreaterThanOrEqual(2);
      expect(await receptions.get(first.id)).toEqual(first);
    });

    it('pages the list by 20', async () => {
      const w = await warehouse();
      const id = await article();
      for (let i = 0; i < 21; i += 1)
        await receptions.receive(input(w, [line(id)]), receiverId);

      const page1 = await receptions.list(1);
      const page2 = await receptions.list(2);

      expect(page1.items).toHaveLength(20);
      expect(page2.items.length).toBeGreaterThanOrEqual(1);
      expect(page1.items[19].number).toBeGreaterThan(page2.items[0].number);
    });

    it('answers 404 for a reception that is not there', async () => {
      await expect(receptions.get(randomUUID())).rejects.toMatchObject(
        refusal(404, 'RECEPTION_NOT_FOUND'),
      );
    });

    it('is never edited or deleted, and the database checks the rest', async () => {
      const w = await warehouse();
      const id = await article();
      const received = await receptions.receive(
        input(w, [line(id)]),
        receiverId,
      );

      await expect(
        prisma.$executeRaw`UPDATE "StockReception" SET "originName" = 'x' WHERE "id" = ${received.id}`,
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.$executeRaw`DELETE FROM "StockReception" WHERE "id" = ${received.id}`,
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.$executeRaw`UPDATE "StockReceptionLine" SET "quantity" = 99 WHERE "id" = ${received.lines[0].id}`,
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.$executeRaw`DELETE FROM "StockReceptionLine" WHERE "id" = ${received.lines[0].id}`,
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.$executeRaw`INSERT INTO "StockReception" ("id","eventId","warehouseId","originType","originName","documentType","reason","receivedById")
          VALUES (${randomUUID()}, ${randomUUID()}::uuid, ${w}, 'OTHER', 'x', 'INVOICE', 'OTHER', ${receiverId}::uuid)`,
      ).rejects.toThrow(/document_number_check/);
      await expect(
        prisma.$executeRaw`INSERT INTO "StockReceptionLine" ("id","receptionId","batchId","quantity","unitPrice")
          VALUES (${randomUUID()}, ${received.id}, ${received.lines[0].batchId}, 0, 1)`,
      ).rejects.toThrow(/quantity_check/);
      await expect(
        prisma.$executeRaw`INSERT INTO "StockReceptionLine" ("id","receptionId","batchId","quantity","unitPrice")
          VALUES (${randomUUID()}, ${received.id}, ${received.lines[0].batchId}, 1, -1)`,
      ).rejects.toThrow(/unitPrice_check/);

      // One reception per event and per number.
      for (const [eventId, number] of [
        [received.eventId, received.number + 1_000_000],
        [randomUUID(), received.number],
      ])
        await expect(
          prisma.$executeRaw`INSERT INTO "StockReception" ("id","number","eventId","warehouseId","originType","originName","documentType","reason","receivedById")
            VALUES (${randomUUID()}, ${number}, ${eventId}::uuid, ${w}, 'OTHER', 'x', 'NONE', 'OTHER', ${receiverId}::uuid)`,
        ).rejects.toThrow(/23505/);
      // Nothing names a warehouse, account, reception or batch that is not there.
      for (const [warehouseId, accountId] of [
        [randomUUID(), receiverId],
        [w, randomUUID()],
      ])
        await expect(
          prisma.$executeRaw`INSERT INTO "StockReception" ("id","eventId","warehouseId","originType","originName","documentType","reason","receivedById")
            VALUES (${randomUUID()}, ${randomUUID()}::uuid, ${warehouseId}, 'OTHER', 'x', 'NONE', 'OTHER', ${accountId}::uuid)`,
        ).rejects.toThrow(/23503/);
      for (const [receptionId, batchId] of [
        [randomUUID(), received.lines[0].batchId],
        [received.id, randomUUID()],
      ])
        await expect(
          prisma.$executeRaw`INSERT INTO "StockReceptionLine" ("id","receptionId","batchId","quantity","unitPrice")
            VALUES (${randomUUID()}, ${receptionId}, ${batchId}, 1, 1)`,
        ).rejects.toThrow(/23503/);
      expect(await receptions.get(received.id)).toEqual(received);
    });
  });
});
