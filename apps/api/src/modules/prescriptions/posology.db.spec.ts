import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { PrescriptionsService } from './prescriptions.service';
import { PrismaService } from '../../prisma/prisma.service';
import { seedProfessional } from '../../testing/professional.fixture';

const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' && url ? describe : describe.skip;

suite('posology in the database', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  let prisma: PrismaService;
  let service: PrescriptionsService;
  let prescriptionId: string;
  let itemId: string;

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: actorId,
        username: `pos${run}`,
        passwordHash: 'x',
        role: 'STUDENT',
      },
    });
    service = new PrescriptionsService(prisma);
    const patient = await prisma.patient.create({
      data: {
        rut: `pos-${run}`,
        firstName: 'P',
        lastName: 'O',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    const professionalId = await seedProfessional(prisma, `pos-${run}`);
    const encounter = await prisma.encounter.create({
      data: {
        patientId: patient.id,
        professionalId,
        date: new Date(),
        status: 'IN_PROGRESS',
      },
    });
    const medication = await prisma.medication.create({
      data: {
        code: `POS-${run}`,
        name: `pos ${run}`,
        activePrinciple: 'S',
        batches: {
          create: [
            {
              lotNumber: `POS-${run}`,
              expirationDate: new Date('2099-01-01'),
              stock: 100,
            },
          ],
        },
      },
    });

    const written = await service.prescribe(
      patient.id,
      {
        encounterId: encounter.id,
        items: [
          {
            medicationId: medication.id,
            posology: {
              dose: 0.25,
              every: 8,
              everyUnit: 'HOUR',
              duration: 7,
              durationUnit: 'DAY',
            },
            instructions: 'Con las comidas',
          },
        ],
      },
      actorId,
    );
    prescriptionId = written.id;
    itemId = written.items[0].id;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('keeps the posology and its computed quantity', async () => {
    const read = await service.get(prescriptionId);

    expect(read.items[0]).toMatchObject({
      quantity: 6,
      reservedQuantity: 6,
      posology: {
        dose: 0.25,
        every: 8,
        everyUnit: 'HOUR',
        duration: 7,
        durationUnit: 'DAY',
      },
      instructions: 'Con las comidas',
    });
  });

  it.each([
    ['a dose without how long', { duration: null, durationUnit: null }],
    ['an interval without its unit', { everyUnit: null }],
    ['"vez" with an interval', { durationUnit: 'TIMES' as const }],
    ['no interval for a time', { every: null, everyUnit: null }],
    ['"vez" as the interval', { everyUnit: 'TIMES' as const }],
    ['a unit of "por" without its number', { duration: null }],
    ['a number of "por" without its unit', { durationUnit: null }],
    ['how long without a dose', { dose: null }],
    ['a unit of "cada" without its number', { every: null }],
  ])('refuses %s', async (_label, data) => {
    await expect(
      prisma.prescriptionItem.update({ where: { id: itemId }, data }),
    ).rejects.toThrow(/PrescriptionItem_posology_check/);
  });
});
