import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../prisma/prisma.service';
import { PatientsService } from './patients.service';

// Opt-in like patient-insurance.db.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The real schema decides, so
// Patient_gestationalAge_check is exercised, including its null cases.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('patient gestational age against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const created: string[] = [];
  let prisma: PrismaService;
  let service: PatientsService;
  let seq = 0;

  const names = () => ({
    rut: `ga-${run}-${seq++}`,
    firstName: `P${seq}`,
    lastName: `Gestation-${run}`,
    dateOfBirth: '2026-12-01',
    sex: 'FEMALE' as const,
    healthInsurance: 'NONE' as const,
  });
  const track = <T extends { id: string }>(patient: T) => {
    created.push(patient.id);
    return patient;
  };
  const setRaw = (id: string, weeks: number | null, days: number | null) =>
    prisma.$executeRaw`UPDATE "Patient"
      SET "gestationalWeeksAtBirth" = ${weeks}::integer,
          "gestationalDaysAtBirth" = ${days}::integer
      WHERE "id" = ${id}`;

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    service = new PatientsService(prisma);
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.patient.deleteMany({ where: { id: { in: created } } });
    await prisma.$disconnect();
  });

  it('stores the gestational age given on creation and keeps null otherwise', async () => {
    const premature = track(
      await service.create({
        ...names(),
        gestationalWeeksAtBirth: 32,
        gestationalDaysAtBirth: 4,
      }),
    );
    const unrecorded = track(await service.create(names()));

    expect(premature).toMatchObject({
      gestationalWeeksAtBirth: 32,
      gestationalDaysAtBirth: 4,
    });
    expect(unrecorded).toMatchObject({
      gestationalWeeksAtBirth: null,
      gestationalDaysAtBirth: null,
    });
  });

  it('records and changes it through an edit', async () => {
    const patient = track(await service.create(names()));

    await service.update(patient.id, {
      gestationalWeeksAtBirth: 29,
      gestationalDaysAtBirth: 0,
    });
    const changed = await service.update(patient.id, {
      gestationalWeeksAtBirth: 30,
      gestationalDaysAtBirth: 2,
    });

    expect(changed).toMatchObject({
      gestationalWeeksAtBirth: 30,
      gestationalDaysAtBirth: 2,
    });
  });

  it('keeps it when an edit does not mention it', async () => {
    const patient = track(
      await service.create({
        ...names(),
        gestationalWeeksAtBirth: 36,
        gestationalDaysAtBirth: 6,
      }),
    );

    const edited = await service.update(patient.id, { firstName: 'Augusta' });

    expect(edited).toMatchObject({
      gestationalWeeksAtBirth: 36,
      gestationalDaysAtBirth: 6,
    });
  });

  it.each([
    [32, null],
    [null, 3],
    [21, 0],
    [45, 0],
    [32, 7],
    [32, -1],
  ])('the database refuses %s+%s', async (weeks, days) => {
    const patient = track(await service.create(names()));

    await expect(setRaw(patient.id, weeks, days)).rejects.toThrow(
      /Patient_gestationalAge_check/,
    );
  });

  it.each([
    [22, 0],
    [44, 6],
    [40, 0],
  ])('the database accepts the bounds %i+%i', async (weeks, days) => {
    const patient = track(await service.create(names()));

    await expect(setRaw(patient.id, weeks, days)).resolves.toBe(1);
  });
});
