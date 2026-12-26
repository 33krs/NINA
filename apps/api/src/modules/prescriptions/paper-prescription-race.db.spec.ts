import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { PrismaService } from '../../prisma/prisma.service';
import { seedProfessional } from '../../testing/professional.fixture';
import { PrescriptionsService } from './prescriptions.service';

const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' && url ? describe : describe.skip;

/** Only Date is faked: the driver keeps its real timers. */
const at = (iso: string) => {
  jest.useFakeTimers({
    doNotFake: [
      'nextTick',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'queueMicrotask',
      'hrtime',
      'performance',
    ],
  });
  jest.setSystemTime(new Date(iso));
};

suite('paper prescriptions under concurrency and at Chile midnight', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  let prisma: PrismaService;
  let service: PrescriptionsService;
  let patientId: string;
  let encounterId: string;

  const medication = (label: string, stock: number) =>
    prisma.medication.create({
      data: {
        code: `${label}-${run}`,
        name: `${label} ${run}`,
        activePrinciple: 'S',
        batches: {
          create: [
            {
              lotNumber: `${label}-${run}`,
              expirationDate: new Date('2099-01-01'),
              stock,
            },
          ],
        },
      },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: actorId,
        username: `race${run}`,
        passwordHash: 'x',
        role: 'STUDENT',
      },
    });
    service = new PrescriptionsService(prisma);
    patientId = (
      await prisma.patient.create({
        data: {
          rut: `race-${run}`,
          firstName: 'P',
          lastName: 'P',
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
        },
      })
    ).id;
    encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId: await seedProfessional(prisma, `race-${run}`),
          date: new Date(),
          status: 'IN_PROGRESS',
        },
      })
    ).id;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('never reserves over stock, paper and encounter ones at once', async () => {
    const medicationId = (await medication('RACE', 10)).id;
    const items = [{ medicationId, quantity: 3 }];

    await Promise.all(
      Array.from({ length: 6 }, () => [
        service.prescribe(patientId, { encounterId, items }, actorId),
        service.registerFromPaper(
          patientId,
          { diagnosisCode: 'J00', origin: 'Hospital base', items },
          actorId,
        ),
      ]).flat(),
    );

    const reserved = await prisma.prescriptionItem.aggregate({
      where: { medicationId },
      _sum: { reservedQuantity: true },
    });
    expect(reserved._sum.reservedQuantity).toBe(10);
  });

  it('takes the date limits from the day in Chile', async () => {
    const medicationId = (await medication('MIDNIGHT', 50)).id;
    const register = (date: string, validUntil: string) =>
      service.registerFromPaper(
        patientId,
        {
          date,
          validUntil,
          diagnosisCode: 'J00',
          origin: 'Hospital base',
          items: [{ medicationId, quantity: 1 }],
        },
        actorId,
      );
    const refused = { response: { details: [{ field: 'date' }] } };

    // 23:59:30 on 25 December in Chile, already the 26th in UTC.
    at('2026-12-26T02:59:30.000Z');
    await expect(register('2026-12-26', '2027-01-01')).rejects.toMatchObject(
      refused,
    );
    await expect(register('2025-12-25', '2026-12-25')).resolves.toMatchObject({
      state: 'TO_DISPATCH',
    });

    // 00:00:30 on 26 December in Chile.
    at('2026-12-26T03:00:30.000Z');
    await expect(register('2025-12-25', '2026-12-26')).rejects.toMatchObject(
      refused,
    );
    await expect(register('2026-12-26', '2027-01-01')).resolves.toMatchObject({
      state: 'TO_DISPATCH',
    });
  });
});
