import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../prisma/prisma.service';
import { PatientsService } from './patients.service';

// Opt-in like patient-gestation.db.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The real schema decides, so
// Patient_birthWeight_check is exercised, including its null case.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('patient birth weight against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const created: string[] = [];
  let prisma: PrismaService;
  let service: PatientsService;
  let seq = 0;

  const names = () => ({
    rut: `bw-${run}-${seq++}`,
    firstName: `P${seq}`,
    lastName: `BirthWeight-${run}`,
    dateOfBirth: '2026-12-01',
    sex: 'FEMALE' as const,
    healthInsurance: 'NONE' as const,
  });
  const track = <T extends { id: string }>(patient: T) => {
    created.push(patient.id);
    return patient;
  };
  const rowOf = async (id: string) =>
    (
      await prisma.$queryRaw<{ row: Record<string, unknown> }[]>`
        SELECT row_to_json(p) AS row FROM "Patient" p WHERE p."id" = ${id}`
    )[0].row;
  const setRaw = (id: string, grams: number | null) =>
    prisma.$executeRaw`UPDATE "Patient"
      SET "birthWeightGrams" = ${grams}::integer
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

  it('stores the birth weight given on creation and keeps null otherwise', async () => {
    const weighed = track(
      await service.create({ ...names(), birthWeightGrams: 2350 }),
    );
    const unrecorded = track(await service.create(names()));

    expect(weighed).toMatchObject({ birthWeightGrams: 2350 });
    expect(unrecorded).toMatchObject({ birthWeightGrams: null });
  });

  it('records and changes it through an edit', async () => {
    const patient = track(await service.create(names()));

    await service.update(patient.id, { birthWeightGrams: 2100 });
    const changed = await service.update(patient.id, {
      birthWeightGrams: 2200,
    });

    expect(changed).toMatchObject({ birthWeightGrams: 2200 });
  });

  it('keeps it when an edit does not mention it', async () => {
    const patient = track(
      await service.create({ ...names(), birthWeightGrams: 4150 }),
    );

    const edited = await service.update(patient.id, { firstName: 'Augusta' });

    expect(edited).toMatchObject({ birthWeightGrams: 4150 });
  });

  it.each([199, 7001, 0, -1])('the database refuses %s g', async (grams) => {
    const patient = track(await service.create(names()));

    await expect(setRaw(patient.id, grams)).rejects.toThrow(
      /Patient_birthWeight_check/,
    );
  });

  it.each([200, 3250, 7000])('the database accepts %s g', async (grams) => {
    const patient = track(await service.create(names()));

    await expect(setRaw(patient.id, grams)).resolves.toBe(1);
  });

  it('the database accepts no birth weight (null)', async () => {
    const patient = track(
      await service.create({ ...names(), birthWeightGrams: 3000 }),
    );

    await expect(setRaw(patient.id, null)).resolves.toBe(1);
  });

  it('an edit of the weight changes that column and updatedAt, and nothing else', async () => {
    const patient = track(
      await service.create({
        ...names(),
        gestationalWeeksAtBirth: 32,
        gestationalDaysAtBirth: 4,
        birthWeightGrams: 3250,
      }),
    );
    const before = await rowOf(patient.id);

    await service.update(patient.id, { birthWeightGrams: 2222 });
    const after = await rowOf(patient.id);

    const changed = Object.keys(after).filter(
      (column) =>
        JSON.stringify(before[column]) !== JSON.stringify(after[column]),
    );
    expect(changed.sort()).toEqual(['birthWeightGrams', 'updatedAt']);
    expect(after.birthWeightGrams).toBe(2222);
  });

  it('is independent of the gestational age: the extremes of both are stored together', async () => {
    const tiny = track(
      await service.create({
        ...names(),
        gestationalWeeksAtBirth: 44,
        gestationalDaysAtBirth: 6,
        birthWeightGrams: 200,
      }),
    );
    const huge = track(
      await service.create({
        ...names(),
        gestationalWeeksAtBirth: 22,
        gestationalDaysAtBirth: 0,
        birthWeightGrams: 7000,
      }),
    );

    expect(tiny).toMatchObject({
      gestationalWeeksAtBirth: 44,
      birthWeightGrams: 200,
    });
    expect(huge).toMatchObject({
      gestationalWeeksAtBirth: 22,
      birthWeightGrams: 7000,
    });
  });

  it('an edit of the gestational age or the insurance keeps the weight', async () => {
    const patient = track(
      await service.create({ ...names(), birthWeightGrams: 1850 }),
    );

    await service.update(patient.id, {
      gestationalWeeksAtBirth: 30,
      gestationalDaysAtBirth: 0,
    });
    const edited = await service.update(patient.id, {
      healthInsurance: 'FONASA',
      fonasaTier: 'A',
    });

    expect(edited).toMatchObject({ birthWeightGrams: 1850 });
  });
});
