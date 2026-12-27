import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { ReportsService } from './reports.service';

// Opt-in like receptions.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('reports against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  const userId = randomUUID();
  let prisma: PrismaService;
  let reports: ReportsService;
  let pharmacy: { id: string; name: string };
  let store: { id: string; name: string };
  let gauze: string;
  let aspirin: string;
  let gauzeLot: string;
  let aspirinLot: string;

  const warehouse = (name: string) =>
    prisma.warehouse.create({
      data: { code: `${name}-${run}`.toUpperCase(), name: `${name} ${run}` },
    });
  const article = async (name: string) =>
    (
      await prisma.medication.create({
        data: {
          code: `RP-${name}-${run}`,
          name: `${name} ${run}`,
          activePrinciple: 'Test',
        },
      })
    ).id;
  const lot = async (
    medicationId: string,
    lotNumber: string,
    warehouseId = pharmacy.id,
  ) =>
    (
      await prisma.batch.create({
        data: {
          medicationId,
          warehouseId,
          lotNumber,
          expirationDate: new Date('2040-01-31T00:00:00.000Z'),
          stock: 100,
        },
      })
    ).id;
  /** A prescription of one article, delivered at each of those instants. */
  const delivered = async (
    medicationId: string,
    batchId: string,
    deliveries: [quantity: number, at: string][],
  ) => {
    const prescription = await prisma.prescription.create({
      data: {
        patientId,
        status: 'ISSUED',
        items: { create: [{ medicationId, quantity: 50 }] },
      },
      include: { items: true },
    });
    for (const [quantity, at] of deliveries)
      await prisma.prescriptionDispensing.create({
        data: {
          prescriptionId: prescription.id,
          dispensedAt: new Date(at),
          allocations: {
            create: [
              {
                prescriptionItemId: prescription.items[0].id,
                batchId,
                quantity,
              },
            ],
          },
        },
      });
  };
  const mine = <T extends { medication: { id: string } }>(rows: T[]) =>
    rows.filter((row) => [gauze, aspirin].includes(row.medication.id));

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    reports = new ReportsService(prisma);
    await prisma.user.create({
      data: {
        id: userId,
        username: `rp${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `rp-${run}`,
        firstName: 'Report',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    pharmacy = await warehouse('Pharmacy');
    store = await warehouse('Store');
    gauze = await article('Gauze');
    aspirin = await article('Aspirin');
    gauzeLot = await lot(gauze, 'G1');
    aspirinLot = await lot(aspirin, 'A1');
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('articles dispatched', () => {
    beforeAll(async () => {
      await delivered(gauze, gauzeLot, [
        [3, '2031-05-10T12:00:00Z'],
        [2, '2031-05-10T15:00:00Z'],
      ]);
      await delivered(gauze, gauzeLot, [[4, '2031-05-11T12:00:00Z']]);
      // 22:00 of the 10th in Chile, already the 11th in UTC.
      await delivered(aspirin, aspirinLot, [[1, '2031-05-11T02:00:00Z']]);
    });

    it('adds up what each article had delivered in those days of Chile', async () => {
      const rows = await reports.dispatched({
        from: '2031-05-10',
        to: '2031-05-10',
      });

      expect(mine(rows)).toEqual([
        {
          medication: {
            id: aspirin,
            code: `RP-Aspirin-${run}`,
            name: `Aspirin ${run}`,
            strength: null,
            form: null,
            kind: 'MEDICATION',
          },
          quantity: 1,
          prescriptions: 1,
        },
        expect.objectContaining({ quantity: 5, prescriptions: 1 }),
      ]);
    });

    it('counts each prescription once over the whole period', async () => {
      const rows = await reports.dispatched({
        from: '2031-05-10',
        to: '2031-05-11',
      });

      expect(mine(rows)).toMatchObject([
        { medication: { id: aspirin }, quantity: 1, prescriptions: 1 },
        { medication: { id: gauze }, quantity: 9, prescriptions: 2 },
      ]);
    });
  });

  describe('movements by type', () => {
    let waste: { number: number };
    let transfer: { number: number };
    const move = (
      data: {
        type: 'WASTE' | 'TRANSFER';
        reason?: 'DAMAGED';
        destinationWarehouseId?: string;
      },
      at: string,
      batchId: string,
      quantity: number,
      destinationBatchId?: string,
    ) =>
      prisma.stockMovement.create({
        data: {
          ...data,
          eventId: randomUUID(),
          originWarehouseId: pharmacy.id,
          recordedById: userId,
          createdAt: new Date(at),
          lines: {
            create: [
              {
                batchId,
                quantity,
                destinationBatchId,
              },
            ],
          },
        },
      });

    beforeAll(async () => {
      waste = await move(
        { type: 'WASTE', reason: 'DAMAGED' },
        '2032-05-10T12:00:00Z',
        gauzeLot,
        2,
      );
      transfer = await move(
        { type: 'TRANSFER', destinationWarehouseId: store.id },
        '2032-05-11T12:00:00Z',
        aspirinLot,
        1,
        // A transfer adds to another lot, in the warehouse it goes to.
        await lot(aspirin, 'A1', store.id),
      );
      await prisma.stockMovementAnnulment.create({
        data: {
          movement: { connect: { number: waste.number } },
          reason: 'Error',
          annulledBy: { connect: { id: userId } },
        },
      });
    });

    it('lists every line of the period by type, saying which was annulled', async () => {
      const rows = await reports.movements({
        from: '2032-05-10',
        to: '2032-05-11',
      });

      expect(mine(rows)).toEqual([
        expect.objectContaining({
          number: waste.number,
          type: 'WASTE',
          reason: 'DAMAGED',
          destination: null,
          annulled: true,
          quantity: 2,
        }),
        {
          id: expect.any(String),
          number: transfer.number,
          createdAt: new Date('2032-05-11T12:00:00Z'),
          type: 'TRANSFER',
          reason: null,
          origin: pharmacy.name,
          destination: store.name,
          annulled: false,
          medication: expect.objectContaining({ id: aspirin }),
          lotNumber: 'A1',
          expirationDate: '2040-01-31',
          quantity: 1,
        },
      ]);
    });

    it('keeps the type and the days asked', async () => {
      const wastes = await reports.movements({
        from: '2032-05-10',
        to: '2032-05-11',
        type: 'WASTE',
      });
      const second = await reports.movements({
        from: '2032-05-11',
        to: '2032-05-11',
      });

      expect(mine(wastes)).toMatchObject([{ number: waste.number }]);
      expect(mine(second)).toMatchObject([{ number: transfer.number }]);
    });
  });

  it.each([
    ['dispatched', { from: '2033-01-01', to: '2034-01-02' }],
    ['movements', { from: '2033-01-01', to: '2034-01-02' }],
    ['dispatched', { from: '2033-01-02', to: '2033-01-01' }],
  ] satisfies ['dispatched' | 'movements', { from: string; to: string }][])(
    'refuses %s of %j',
    async (report, period) => {
      await expect(reports[report](period)).rejects.toMatchObject({
        status: 400,
        response: { details: [{ field: 'to' }] },
      });
    },
  );

  it('takes a whole leap year', async () => {
    await expect(
      reports.dispatched({ from: '2036-01-01', to: '2036-12-31' }),
    ).resolves.toEqual(expect.any(Array));
  });
});
