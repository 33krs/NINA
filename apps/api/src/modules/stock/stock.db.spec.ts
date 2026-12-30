import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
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
import { PrescriptionsService } from '../prescriptions/prescriptions.service';
import { StockService } from './stock.service';

// Opt-in like receptions.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('stock against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  const actorId = randomUUID();
  let encounterId: string;
  let n = 0;
  let prisma: PrismaService;
  let stock: StockService;
  let prescriptions: PrescriptionsService;

  const dayFromToday = (days: number) =>
    addDays(new Date(`${chileDay(new Date())}T00:00:00.000Z`), days);

  const warehouse = async (
    name: string,
    data: { storageOnly?: boolean; isActive?: boolean } = {},
  ) => {
    n += 1;
    return (
      await prisma.warehouse.create({
        data: { code: `S${run}-${n}`.toUpperCase(), name, ...data },
      })
    ).id;
  };
  const article = async (
    state: {
      name?: string;
      kind?: 'MEDICATION' | 'SUPPLY';
      isActive?: boolean;
    } = {},
  ) => {
    n += 1;
    return (
      await prisma.medication.create({
        data: {
          code: `SC-${run}-${n}`,
          name: `Stock ${run} ${n}`,
          activePrinciple: 'Test',
          ...state,
        },
      })
    ).id;
  };
  const batch = async (
    medicationId: string,
    warehouseId: string,
    over: { lotNumber?: string; expiry?: string; stock?: number } = {},
  ) => {
    n += 1;
    const { lotNumber = `LOT-${run}-${n}`, expiry = '2040-01-01' } = over;
    return (
      await prisma.batch.create({
        data: {
          medicationId,
          warehouseId,
          lotNumber,
          expirationDate: new Date(
            expiry.includes('T') ? expiry : `${expiry}T00:00:00.000Z`,
          ),
          stock: over.stock ?? 10,
        },
      })
    ).id;
  };
  const prescribe = (medicationId: string, quantity: number) =>
    prescriptions.prescribe(
      patientId,
      { encounterId, items: [{ medicationId, quantity }] },
      actorId,
    );
  /** The entries of these articles, in the order the view gives them. */
  const view = async (...ids: string[]) =>
    (await stock.list()).filter((entry) => ids.includes(entry.article.id));
  const of = async (id: string) => (await view(id))[0];

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `sc-${run}`);
    await prisma.$connect();
    stock = new StockService(prisma);
    prescriptions = new PrescriptionsService(prisma);
    await prisma.user.create({
      data: {
        id: actorId,
        username: `sc${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `sc-${run}`,
        firstName: 'Stock',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId: professionalIdOf(`sc-${run}`),
          date: new Date('2035-03-01T10:00:00Z'),
          status: 'IN_PROGRESS',
        },
      })
    ).id;
  });

  afterAll(async () => prisma?.$disconnect());

  it('breaks an article down by warehouse and lot', async () => {
    // Created in the other order, so the codes do not sort like the names.
    const south = await warehouse('B south');
    const north = await warehouse('A north');
    const id = await article({ name: `Break ${run}` });
    const late = await batch(id, north, {
      lotNumber: 'L2',
      expiry: '2041-05-01',
      stock: 4,
    });
    const soon = await batch(id, north, { lotNumber: 'L1', stock: 3 });
    const other = await batch(id, south, { lotNumber: 'L1', stock: 2 });

    const entry = await of(id);

    expect(entry).toEqual({
      article: {
        id,
        code: expect.any(String),
        name: `Break ${run}`,
        strength: null,
        form: null,
        kind: 'MEDICATION',
        isActive: true,
        minimumStock: null,
        criticalStock: null,
      },
      total: 9,
      eligible: 9,
      reserved: 0,
      available: 9,
      batches: [
        {
          id: soon,
          warehouse: {
            id: north,
            code: expect.any(String),
            name: 'A north',
            isActive: true,
            storageOnly: false,
          },
          lotNumber: 'L1',
          expirationDate: '2040-01-01',
          stock: 3,
          expired: false,
          dispensable: true,
        },
        expect.objectContaining({ id: late, expirationDate: '2041-05-01' }),
        expect.objectContaining({ id: other, stock: 2 }),
      ],
    });
  });

  it('shows an expired lot without counting it, and counts one that expires today', async () => {
    const w = await warehouse('Expiry');
    const id = await article();
    const stale = await batch(id, w, { expiry: dayFromToday(-1), stock: 5 });
    const today = await batch(id, w, { expiry: dayFromToday(0), stock: 2 });

    const entry = await of(id);

    expect(entry).toMatchObject({ total: 7, eligible: 2, available: 2 });
    expect(entry.batches).toEqual([
      expect.objectContaining({
        id: stale,
        expired: true,
        dispensable: false,
      }),
      expect.objectContaining({
        id: today,
        expired: false,
        dispensable: true,
      }),
    ]);
  });

  it.each([
    ['a storage-only warehouse', { storageOnly: true }],
    ['an inactive warehouse', { isActive: false }],
  ])('shows the stock of %s without counting it', async (_label, state) => {
    const w = await warehouse('Kept', state);
    const id = await article();
    await batch(id, w, { stock: 6 });

    const entry = await of(id);

    expect(entry).toMatchObject({ total: 6, eligible: 0, available: 0 });
    expect(entry.batches).toEqual([
      expect.objectContaining({ expired: false, dispensable: false }),
    ]);
  });

  it('counts what issued prescriptions hold reserved, until they are cancelled', async () => {
    const w = await warehouse('Reserved');
    const id = await article();
    await batch(id, w, { stock: 10 });
    const created = await prescribe(id, 4);

    expect(await of(id)).toMatchObject({
      eligible: 10,
      reserved: 4,
      available: 6,
    });

    await prescriptions.cancel(patientId, created.id, actorId);

    expect(await of(id)).toMatchObject({ reserved: 0, available: 10 });
  });

  it('never shows a negative amount when the reserved stock expired', async () => {
    const w = await warehouse('Short');
    const id = await article();
    const only = await batch(id, w, { stock: 5 });
    await prescribe(id, 5);
    await prisma.batch.update({
      where: { id: only },
      data: { expirationDate: new Date('2001-01-01T00:00:00Z') },
    });

    expect(await of(id)).toMatchObject({
      eligible: 0,
      reserved: 5,
      available: 0,
    });
  });

  it('lists active articles without stock, and inactive ones only while they have some', async () => {
    const w = await warehouse('Empty');
    const bare = await article();
    const emptied = await article();
    await batch(emptied, w, { stock: 0 });
    const retired = await article({ isActive: false });
    const leftover = await article({ isActive: false });
    await batch(leftover, w, { stock: 1 });
    const gauze = await article({ kind: 'SUPPLY' });
    await batch(gauze, w, { stock: 3 });

    const entries = await view(bare, emptied, retired, leftover, gauze);

    expect(entries.map((entry) => entry.article.id).sort()).toEqual(
      [bare, emptied, leftover, gauze].sort(),
    );
    expect(await of(bare)).toMatchObject({
      total: 0,
      eligible: 0,
      reserved: 0,
      available: 0,
      batches: [],
    });
    expect((await of(emptied)).batches).toEqual([]);
    expect((await of(leftover)).article.isActive).toBe(false);
    expect((await of(gauze)).article.kind).toBe('SUPPLY');
  });

  it('keeps an inactive article listed while units of it are reserved', async () => {
    const w = await warehouse('Held');
    const id = await article();
    const only = await batch(id, w, { stock: 2 });
    await prescribe(id, 2);
    await prisma.batch.update({ where: { id: only }, data: { stock: 0 } });
    await prisma.medication.update({
      where: { id },
      data: { isActive: false },
    });

    expect(await of(id)).toMatchObject({
      total: 0,
      reserved: 2,
      available: 0,
    });
  });

  it('does not fail on a stored expiry that is not a calendar day, and does not count it', async () => {
    const w = await warehouse('Odd');
    const id = await article();
    await batch(id, w, { expiry: '2040-01-01T12:00:00.000Z', stock: 8 });

    const entry = await of(id);

    expect(entry).toMatchObject({ total: 8, eligible: 0, available: 0 });
    expect(entry.batches).toEqual([
      expect.objectContaining({
        expirationDate: '2040-01-01',
        expired: false,
        dispensable: false,
      }),
    ]);
  });

  it('carries the stock levels of each article', async () => {
    const created = await prisma.medication.create({
      data: {
        code: `LVL-${run}`.toUpperCase(),
        name: `Levels ${run}`,
        activePrinciple: 'Test',
        minimumStock: 20,
        criticalStock: 5,
      },
    });

    expect((await of(created.id)).article).toMatchObject({
      minimumStock: 20,
      criticalStock: 5,
    });
  });

  it('orders articles by name', async () => {
    const zinc = await article({ name: `${run} zinc` });
    const alcohol = await article({ name: `${run} Alcohol` });

    expect(
      (await view(zinc, alcohol)).map((entry) => entry.article.id),
    ).toEqual([alcohol, zinc]);
  });

  it('reads the stock and the reservations as of the same moment', async () => {
    const w = await warehouse('Snapshot');
    const id = await article();
    const only = await batch(id, w, { stock: 10 });
    const created = await prescribe(id, 4);

    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let ready!: () => void;
    const holding = new Promise<void>((resolve) => (ready = resolve));
    // A delivery of those 4 units, committed between the two reads: the read of
    // the reservations waits for the table.
    const delivery = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE "PrescriptionItem" IN ACCESS EXCLUSIVE MODE`;
      await tx.batch.update({ where: { id: only }, data: { stock: 6 } });
      await tx.prescriptionItem.updateMany({
        where: { prescriptionId: created.id },
        data: { reservedQuantity: 0 },
      });
      ready();
      await released;
    });
    await holding;
    const reading = of(id);
    await delay(400);
    release();
    await delivery;

    expect(await reading).toMatchObject({
      eligible: 10,
      reserved: 4,
      available: 6,
    });
    expect(await of(id)).toMatchObject({ eligible: 6, reserved: 0 });
  });
});
