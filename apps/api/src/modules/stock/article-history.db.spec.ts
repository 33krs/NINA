import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { addDays, chileDay } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import { MovementsService } from '../movements/movements.service';
import { DispatchReversalService } from '../pharmacy/dispatch-reversal.service';
import { PharmacyDispatchService } from '../pharmacy/pharmacy-dispatch.service';
import { PatientDispensingService } from '../prescriptions/patient-dispensing.service';
import { PrescriptionsService } from '../prescriptions/prescriptions.service';
import { ReceptionsService } from '../receptions/receptions.service';
import { StockService } from './stock.service';

// Opt-in like stock.db.spec.ts: a private loopback database that already ran
// `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('the history of an article against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  const patientId = randomUUID();
  const lotNumber = `H-${run}`;
  const expirationDate = '2040-01-01';
  let prisma: PrismaService;
  let stock: StockService;
  let medicationId: string;
  let pharmacy: string;
  let storage: string;
  let prescriptionNumber: number;
  let receptionNumber: number;
  /** The day the records started; a run may cross midnight. */
  let started: string;

  const warehouse = async (name: string) =>
    (
      await prisma.warehouse.create({
        data: { code: `H${run}-${name}`.toUpperCase(), name },
      })
    ).id;
  const today = () => chileDay(new Date());
  const shift = (day: string, days: number) =>
    addDays(new Date(`${day}T00:00:00.000Z`), days);
  const history = async (query: Parameters<StockService['history']>[1] = {}) =>
    (await stock.history(medicationId, query)).items;
  const summary = async (query: Parameters<StockService['history']>[1] = {}) =>
    (await history(query)).map((line) => [
      line.kind,
      line.quantity,
      line.balance,
    ]);

  // One article through every record that moves stock, in order.
  beforeAll(async () => {
    started = today();
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    stock = new StockService(prisma);
    const receptions = new ReceptionsService(prisma);
    const movements = new MovementsService(prisma);
    const prescriptions = new PrescriptionsService(prisma);
    const locks = {
      withPrescriptionLock: <T>(_id: string, work: () => Promise<T>) => work(),
    } as never;
    const dispensing = new PatientDispensingService(
      prisma,
      new PharmacyDispatchService(prisma, locks),
      prescriptions,
      new DispatchReversalService(prisma, locks),
    );
    await prisma.user.create({
      data: {
        id: actorId,
        username: `hst${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `hst-${run}`,
        firstName: 'History',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    pharmacy = await warehouse('A');
    storage = await warehouse('B');
    // Five units nothing recorded, as the stock older than receptions.
    const medication = await prisma.medication.create({
      data: {
        code: `HST-${run}`,
        name: `History ${run}`,
        activePrinciple: 'Synthetic',
        batches: {
          create: {
            warehouseId: pharmacy,
            lotNumber,
            expirationDate: new Date(expirationDate),
            stock: 5,
          },
        },
      },
      include: { batches: true },
    });
    medicationId = medication.id;
    const batchId = medication.batches[0]!.id;

    receptionNumber = (
      await receptions.receive(
        {
          eventId: randomUUID(),
          warehouseId: pharmacy,
          originType: 'INSTITUTION',
          originName: 'Supplier',
          documentType: 'NONE',
          reason: 'PURCHASE',
          lines: [
            {
              medicationId,
              lotNumber,
              expirationDate,
              quantity: 10,
              unitPrice: 1,
            },
          ],
        },
        actorId,
      )
    ).number;

    const prescription = await prisma.prescription.create({
      data: {
        patientId,
        date: new Date(),
        status: 'ISSUED',
        items: {
          create: [{ medicationId, quantity: 4, reservedQuantity: 4 }],
        },
      },
      include: { items: true },
    });
    prescriptionNumber = prescription.number;
    await dispensing.dispatch(
      patientId,
      prescription.id,
      {
        eventId: randomUUID(),
        warehouseId: pharmacy,
        items: [
          {
            itemId: prescription.items[0]!.id,
            lots: [{ batchId, quantity: 4 }],
          },
        ],
      },
      actorId,
    );

    const transfer = (quantity: number) =>
      movements.record(
        {
          eventId: randomUUID(),
          type: 'TRANSFER',
          originWarehouseId: pharmacy,
          destinationWarehouseId: storage,
          lines: [{ batchId, quantity }],
        },
        actorId,
      );
    await transfer(6);
    const stored = await prisma.batch.findFirstOrThrow({
      where: { medicationId, warehouseId: storage },
    });
    await movements.record(
      {
        eventId: randomUUID(),
        type: 'WASTE',
        reason: 'DAMAGED',
        originWarehouseId: storage,
        lines: [{ batchId: stored.id, quantity: 1 }],
      },
      actorId,
    );
    const annulled = await transfer(2);
    await movements.annul(annulled.id, { reason: 'Mistake' }, actorId);
  });

  // The records are append-only, so what this wrote stays in the database.
  afterAll(async () => {
    await prisma?.warehouse.updateMany({
      where: { id: { in: [pharmacy, storage] } },
      data: { isActive: false },
    });
    await prisma?.$disconnect();
  });

  it('accounts for every change in the order it was made, ending in the stock of today', async () => {
    expect(await summary()).toEqual([
      // The annulment of the second transfer, and that transfer.
      ['ANNULMENT', 2, 10],
      ['ANNULMENT', -2, 8],
      ['MOVEMENT', 2, 10],
      ['MOVEMENT', -2, 8],
      ['MOVEMENT', -1, 10],
      ['MOVEMENT', 6, 11],
      ['MOVEMENT', -6, 5],
      ['DISPATCH', -4, 11],
      ['RECEPTION', 10, 15],
      ['OPENING', 5, 5],
    ]);
    const entry = (await stock.list()).find(
      ({ article }) => article.id === medicationId,
    );
    expect(entry?.total).toBe(10);
  });

  it('names the record behind each line and the lot it changed', async () => {
    const lines = await history();

    expect(lines.find((line) => line.kind === 'DISPATCH')).toMatchObject({
      reference: { number: prescriptionNumber },
      movementType: null,
      warehouse: { id: pharmacy, name: 'A' },
      lotNumber,
      expirationDate,
    });
    expect(lines.find((line) => line.kind === 'RECEPTION')).toMatchObject({
      reference: { number: receptionNumber },
    });
    expect(lines[0]).toMatchObject({
      kind: 'ANNULMENT',
      movementType: 'TRANSFER',
      warehouse: { id: pharmacy },
    });
  });

  it('balances one warehouse on its own', async () => {
    expect(await summary({ warehouseId: storage })).toEqual([
      ['ANNULMENT', -2, 5],
      ['MOVEMENT', 2, 7],
      ['MOVEMENT', -1, 5],
      ['MOVEMENT', 6, 6],
      ['OPENING', 0, 0],
    ]);
    expect(await summary({ lotNumber: 'none-such' })).toEqual([
      ['OPENING', 0, 0],
    ]);
  });

  it('shows the changes of the days asked for, both included', async () => {
    expect(await summary({ from: started, to: today() })).toEqual(
      await summary(),
    );
    expect(await summary({ from: shift(today(), 1) })).toEqual([
      ['OPENING', 10, 10],
    ]);
    expect(await summary({ to: shift(started, -1) })).toEqual([
      ['OPENING', 5, 5],
    ]);
  });

  it('answers 404 for an article that does not exist', async () => {
    await expect(stock.history(randomUUID(), {})).rejects.toMatchObject({
      response: { code: 'ARTICLE_NOT_FOUND' },
    });
  });
});
