import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { chileDay } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import { oneItemDispatches } from '../../testing/one-item-dispatch.fixture';
import { DispatchReversalService } from '../pharmacy/dispatch-reversal.service';
import { StockService } from '../stock/stock.service';
import { PatientReportsService } from './patient-reports.service';
import { ReportsService } from './reports.service';

// Opt-in: a private loopback database that already ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  new URL(url).hostname === '127.0.0.1'
    ? describe
    : describe.skip;

suite('what reads the dispatches once one is undone', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  let prisma: PrismaService;
  let medicationId: string;
  let undo: () => Promise<void>;
  /** Everything the reports say of this article and this patient. */
  let said: () => Promise<Record<string, unknown>>;

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: actorId,
        username: `rev${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    const name = `Reversal ${run}`;
    medicationId = (
      await prisma.medication.create({
        data: {
          code: `REV-${run}`,
          name,
          activePrinciple: 'Synthetic',
          sentinel: true,
          controlled: true,
          batches: {
            create: {
              lotNumber: `REV-${run}`,
              expirationDate: new Date('2099-01-01'),
              stock: 10,
            },
          },
        },
      })
    ).id;
    const prescription = await prisma.prescription.create({
      data: {
        patient: {
          create: {
            rut: `rev-${run}`,
            firstName: 'Reversal',
            lastName: run,
            dateOfBirth: new Date('1990-01-01'),
            isSimulated: true,
            healthProblems: {
              // Essential hypertension, which GES guarantees.
              create: {
                code: 'I10',
                startedOn: new Date('2020-01-01'),
                recordedById: actorId,
              },
            },
          },
        },
        date: new Date(),
        status: 'ISSUED',
        items: {
          create: [{ medicationId, quantity: 4, reservedQuantity: 4 }],
        },
      },
      include: { items: true },
    });
    const { eventId } = await oneItemDispatches(prisma).deliver({
      prescriptionId: prescription.id,
      itemId: prescription.items[0].id,
      quantity: 3,
    });
    undo = () =>
      new DispatchReversalService(prisma, {
        withPrescriptionLock: <T>(_id: string, work: () => Promise<T>) =>
          work(),
      } as never).reverse({
        prescriptionId: prescription.id,
        dispensingId: eventId,
        reason: 'Error',
        reversedById: actorId,
      });
    const reports = new ReportsService(prisma);
    const patients = new PatientReportsService(prisma);
    const today = chileDay(new Date());
    const days = { from: today, to: today };
    said = async () => ({
      dispatched: (await reports.dispatched(days))
        .filter((row) => row.medication.id === medicationId)
        .map((row) => row.quantity),
      valued: (await reports.valued(days))
        .filter((row) => row.number === prescription.number)
        .map((row) => row.units),
      hourly: (await reports.hourly(days)).reduce(
        (total, row) => total + row.units,
        0,
      ),
      sentinel: (await patients.sentinel(days))
        .filter((row) => row.medication === name)
        .map((row) => row.units),
      monitored: (await patients.monitoredPatients(days))
        .filter((row) => row.medication.id === medicationId)
        .map((row) => [row.retrievals, row.units]),
      ges: (await patients.ges())
        .filter((row) => row.patient.lastName === run)
        .map((row) => row.lastDispensedAt !== null),
      balance: (await reports.balance(days))
        .filter((row) => row.medication.id === medicationId)
        .map((row) => [row.opening, row.entries, row.exits, row.closing]),
    });
  });

  afterAll(async () => prisma?.$disconnect());

  it('counts it nowhere as delivered, and shows both in the history', async () => {
    const before = await said();
    expect(before).toMatchObject({
      dispatched: [3],
      valued: [3],
      sentinel: [3],
      monitored: [[1, 3]],
      ges: [true],
      balance: [[10, 0, 3, 7]],
    });

    await undo();

    expect(await said()).toEqual({
      dispatched: [],
      valued: [],
      hourly: (before.hourly as number) - 3,
      sentinel: [],
      monitored: [],
      ges: [false],
      balance: [[10, 3, 3, 10]],
    });
    const { items } = await new StockService(prisma).history(medicationId, {});
    expect(
      items.map(({ kind, quantity, balance }) => [kind, quantity, balance]),
    ).toEqual([
      ['REVERSAL', 3, 10],
      ['DISPATCH', -3, 7],
      ['OPENING', 10, 10],
    ]);
  });
});
