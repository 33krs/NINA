import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { recordedChanges } from '../stock/recorded-changes';
import { ReportsService } from './reports.service';

// Opt-in like receptions.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`. Each report reads its own years, so what other
// specs record stays out of them.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('stock and dispatch reports against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  const userId = randomUUID();
  const patient = {
    identificationType: 'RUN',
    rut: `pr-${run}`,
    firstName: 'Period',
    lastName: 'Patient',
  };
  let prisma: PrismaService;
  let reports: ReportsService;
  let pharmacy: string;
  let store: string;

  const warehouse = async (name: string) =>
    (
      await prisma.warehouse.create({
        data: { code: `${name}-${run}`.toUpperCase(), name: `${name} ${run}` },
      })
    ).id;
  const article = async (name: string, isActive = true) =>
    (
      await prisma.medication.create({
        data: {
          code: `PR-${name}-${run}`,
          name: `${name} ${run}`,
          activePrinciple: 'Test',
          isActive,
        },
      })
    ).id;
  const lot = async (
    medicationId: string,
    lotNumber: string,
    warehouseId: string,
    stock: number,
  ) =>
    (
      await prisma.batch.create({
        data: {
          medicationId,
          warehouseId,
          lotNumber,
          expirationDate: new Date('2040-01-31T00:00:00.000Z'),
          stock,
        },
      })
    ).id;
  const reception = (
    batchId: string,
    quantity: number,
    unitPrice: number,
    at: string,
  ) =>
    prisma.stockReception.create({
      data: {
        eventId: randomUUID(),
        warehouseId: pharmacy,
        originType: 'INSTITUTION',
        originName: 'Proveedor',
        documentType: 'NONE',
        reason: 'PURCHASE',
        receivedById: userId,
        createdAt: new Date(at),
        lines: { create: [{ batchId, quantity, unitPrice }] },
      },
    });
  const prescription = async (
    medicationIds: string[],
    data: Record<string, unknown> = {},
  ) =>
    prisma.prescription.create({
      data: {
        patientId,
        status: 'ISSUED',
        ...data,
        items: {
          create: medicationIds.map((medicationId) => ({
            medicationId,
            quantity: 50,
          })),
        },
      },
      include: { items: true },
    });
  type Written = Awaited<ReturnType<typeof prescription>>;
  /** One dispatch of a prescription: units of its items from lots. */
  const dispatch = (
    written: Written,
    at: string,
    taken: [medicationId: string, batchId: string, quantity: number][],
  ) =>
    prisma.prescriptionDispensing.create({
      data: {
        prescriptionId: written.id,
        dispensedAt: new Date(at),
        allocations: {
          create: taken.map(([medicationId, batchId, quantity]) => ({
            prescriptionItemId: written.items.find(
              (item) => item.medicationId === medicationId,
            )!.id,
            batchId,
            quantity,
          })),
        },
      },
    });

  /** Rows of this run: an earlier one may have written in the same years. */
  const own = <T extends { patient: { rut: string | null } }>(rows: T[]) =>
    rows.filter((row) => row.patient.rut === patient.rut);

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    reports = new ReportsService(prisma);
    await prisma.professional.create({
      data: { id: userId, name: 'Synthetic', profession: 'PHYSICIAN' },
    });
    await prisma.user.create({
      data: {
        id: userId,
        username: `pr${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: patient.rut,
        firstName: patient.firstName,
        lastName: patient.lastName,
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    pharmacy = await warehouse('Pharmacy');
    store = await warehouse('Store');
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('movement and balance', () => {
    let held: string;
    let idle: string;
    let gone: string;
    const march = { from: '2037-03-01', to: '2037-03-31' };
    const rowsOf = async (query: {
      from: string;
      to: string;
      warehouseId?: string;
    }) =>
      (await reports.balance(query)).filter((row) =>
        [held, idle, gone].includes(row.medication.id),
      );
    const figures = async (query: Parameters<typeof rowsOf>[0]) => {
      const row = (await rowsOf(query)).find(
        ({ medication }) => medication.id === held,
      )!;
      return [row.opening, row.entries, row.exits, row.closing];
    };

    beforeAll(async () => {
      held = await article('Held');
      idle = await article('Idle');
      gone = await article('Gone', false);
      const own = await lot(held, 'H1', pharmacy, 20);
      const stored = await lot(held, 'H1', store, 3);
      await reception(own, 10, 100, '2037-03-05T12:00:00Z');
      const written = await prescription([held]);
      await dispatch(written, '2037-03-10T12:00:00Z', [[held, own, 4]]);
      await dispatch(written, '2037-04-10T12:00:00Z', [[held, own, 1]]);
      const move = (
        type: 'TRANSFER' | 'WASTE',
        at: string,
        quantity: number,
        destinationBatchId?: string,
      ) =>
        prisma.stockMovement.create({
          data: {
            type,
            ...(type === 'WASTE'
              ? { reason: 'DAMAGED' as const }
              : { destinationWarehouseId: store }),
            eventId: randomUUID(),
            originWarehouseId: pharmacy,
            recordedById: userId,
            createdAt: new Date(at),
            lines: {
              create: [{ batchId: own, quantity, destinationBatchId }],
            },
          },
        });
      await move('TRANSFER', '2037-03-15T12:00:00Z', 3, stored);
      const waste = await move('WASTE', '2037-03-20T12:00:00Z', 2);
      await prisma.stockMovementAnnulment.create({
        data: {
          movement: { connect: { id: waste.id } },
          reason: 'Error',
          annulledBy: { connect: { id: userId } },
          createdAt: new Date('2037-04-02T12:00:00Z'),
        },
      });
    });

    it('balances the period, with transfers between warehouses left out', async () => {
      expect(await figures(march)).toEqual([18, 10, 6, 22]);
      // The annulment counts when it was made.
      expect(await figures({ from: '2037-04-01', to: '2037-04-30' })).toEqual([
        22, 2, 1, 23,
      ]);
    });

    it('counts the transfers of one warehouse', async () => {
      expect(await figures({ ...march, warehouseId: store })).toEqual([
        0, 3, 0, 3,
      ]);
      expect(await figures({ ...march, warehouseId: pharmacy })).toEqual([
        18, 10, 9, 19,
      ]);
    });

    it('lists every active article, and an inactive one with nothing to say not', async () => {
      const rows = await rowsOf(march);

      expect(rows.map(({ medication }) => medication.id)).toEqual([held, idle]);
      expect(rows[1]).toEqual({
        medication: {
          id: idle,
          code: `PR-Idle-${run}`,
          name: `Idle ${run}`,
          strength: null,
          form: null,
          kind: 'MEDICATION',
        },
        opening: 0,
        entries: 0,
        exits: 0,
        closing: 0,
      });
    });

    it('reads no further back than the instant it is asked from', async () => {
      const changes = await recordedChanges(
        prisma,
        held,
        new Date('2037-04-01T03:00:00Z'),
      );

      // The annulment of a movement of March is of April.
      expect(
        changes
          .map(({ at, quantity }) => [at.toISOString().slice(0, 10), quantity])
          .sort(),
      ).toEqual([
        ['2037-04-02', 2],
        ['2037-04-10', -1],
      ]);
    });

    it('refuses more than a year', async () => {
      await expect(
        reports.balance({ from: '2037-01-01', to: '2038-01-02' }),
      ).rejects.toMatchObject({ status: 400 });
    });
  });

  describe('valued prescriptions', () => {
    let first: Written;
    let second: Written;

    beforeAll(async () => {
      const priced = await article('Priced');
      const free = await article('Unpriced');
      // One lot received at two prices, and sent on to another warehouse.
      const received = await lot(priced, 'P1', pharmacy, 36);
      await reception(received, 10, 100, '2038-01-05T12:00:00Z');
      await reception(received, 30, 200, '2038-01-06T12:00:00Z');
      const moved = await lot(priced, 'P1', store, 4);
      const unreceived = await lot(free, 'U1', pharmacy, 50);
      first = await prescription([priced, free]);
      await dispatch(first, '2038-06-10T12:00:00Z', [
        [priced, moved, 4],
        [free, unreceived, 2],
      ]);
      await dispatch(first, '2038-06-11T12:00:00Z', [[free, unreceived, 3]]);
      second = await prescription([free]);
      await dispatch(second, '2038-06-12T12:00:00Z', [[free, unreceived, 5]]);
    });

    it('values what has a price and tells apart what has none', async () => {
      const rows = own(
        await reports.valued({ from: '2038-06-01', to: '2038-06-30' }),
      );

      expect(rows).toEqual([
        {
          number: first.number,
          patient,
          units: 9,
          value: 700,
          unpricedUnits: 5,
        },
        {
          number: second.number,
          patient,
          units: 5,
          // Nothing of it has a price, which is not the same as costing $0.
          value: null,
          unpricedUnits: 5,
        },
      ]);
    });

    it('takes only what was delivered in those days', async () => {
      const rows = own(
        await reports.valued({ from: '2038-06-11', to: '2038-06-11' }),
      );

      expect(rows).toEqual([expect.objectContaining({ units: 3 })]);
    });
  });

  describe('dispatched by hour', () => {
    let year = 2100;

    beforeAll(async () => {
      // Hours add up everything of those days and a dispatch is never deleted,
      // so each run takes the first July that has none.
      while (
        await prisma.prescriptionDispensing.count({
          where: {
            dispensedAt: {
              gte: new Date(`${year}-07-01T00:00:00Z`),
              lt: new Date(`${year}-08-02T00:00:00Z`),
            },
          },
        })
      )
        year += 1;
      const hourly = await article('Hourly');
      const batch = await lot(hourly, 'T1', pharmacy, 100);
      const one = await prescription([hourly]);
      const other = await prescription([hourly]);
      // July is winter in Chile: four hours behind UTC.
      await dispatch(one, `${year}-07-01T12:10:00Z`, [[hourly, batch, 1]]);
      await dispatch(one, `${year}-07-01T12:50:00Z`, [[hourly, batch, 2]]);
      await dispatch(other, `${year}-07-02T12:30:00Z`, [[hourly, batch, 3]]);
      await dispatch(other, `${year}-07-01T15:00:00Z`, [[hourly, batch, 4]]);
    });

    it('adds up each hour of the Chile clock over the days asked', async () => {
      expect(
        await reports.hourly({ from: `${year}-07-01`, to: `${year}-07-31` }),
      ).toEqual([
        { hour: 8, dispensings: 3, prescriptions: 2, units: 6 },
        { hour: 11, dispensings: 1, prescriptions: 1, units: 4 },
      ]);
    });
  });

  describe('registered from paper', () => {
    let typed: Written;
    let attached: Written;

    beforeAll(async () => {
      const paper = await article('Paper');
      typed = await prescription([paper], {
        date: new Date('2041-01-02T00:00:00Z'),
        paperRegisteredAt: new Date('2041-01-10T12:00:00Z'),
        recordedById: userId,
        type: 'MORBIDITY',
        validUntil: new Date('2041-02-01T00:00:00Z'),
        diagnosisCode: 'E11.9',
        origin: 'Hospital base',
      });
      const encounter = await prisma.encounter.create({
        data: {
          patientId,
          professionalId: userId,
          date: new Date('2041-01-03T13:00:00Z'),
          status: 'IN_PROGRESS',
        },
      });
      attached = await prescription([paper], {
        date: new Date('2041-01-03T00:00:00Z'),
        paperRegisteredAt: new Date('2041-01-11T12:00:00Z'),
        recordedById: userId,
        encounterId: encounter.id,
        diagnosisCode: 'I10',
        status: 'CANCELLED',
      });
      // Written in the system, so not listed.
      await prescription([paper], { date: new Date('2041-01-10T12:00:00Z') });
    });

    it('lists what was typed from paper in those days, by number', async () => {
      const rows = own(
        await reports.paper({ from: '2041-01-01', to: '2041-01-31' }),
      );

      expect(rows).toEqual([
        {
          id: typed.id,
          number: typed.number,
          date: new Date('2041-01-02T00:00:00Z'),
          paperRegisteredAt: new Date('2041-01-10T12:00:00Z'),
          patient,
          type: 'MORBIDITY',
          origin: 'Hospital base',
          encounterDate: null,
          diagnosis: { code: 'E11.9', name: expect.any(String) },
          recordedBy: `pr${run}`,
          state: 'TO_DISPATCH',
        },
        expect.objectContaining({
          number: attached.number,
          origin: null,
          encounterDate: new Date('2041-01-03T13:00:00Z'),
          diagnosis: { code: 'I10', name: expect.any(String) },
          state: 'CANCELLED',
        }),
      ]);
      expect(rows[0].diagnosis?.name).not.toBe('');
    });

    it('goes by the day it was registered, not the day it is of', async () => {
      expect(
        own(await reports.paper({ from: '2041-01-02', to: '2041-01-03' })),
      ).toEqual([]);
    });
  });
});
