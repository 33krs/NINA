import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../prisma/prisma.service';
import { PatientsService } from './patients.service';

// Opt-in like patient-status.db.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The real schema decides, so
// Patient_fonasaTier_check is exercised, including its null cases.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('patient health insurance against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const created: string[] = [];
  let prisma: PrismaService;
  let service: PatientsService;
  let seq = 0;

  const names = () => ({
    rut: `in-${run}-${seq++}`,
    firstName: `P${seq}`,
    lastName: `Insurance-${run}`,
    dateOfBirth: '2026-12-01',
    sex: 'FEMALE' as const,
  });
  const track = <T extends { id: string }>(patient: T) => {
    created.push(patient.id);
    return patient;
  };
  // A row written straight to the table, the way patients existed before the
  // previsión was recorded.
  const legacy = async () =>
    track(
      await prisma.patient.create({
        data: {
          ...names(),
          dateOfBirth: new Date('2026-12-01'),
          isSimulated: true,
        },
      }),
    );
  const setRaw = (id: string, insurance: string | null, tier: string | null) =>
    prisma.$executeRaw`UPDATE "Patient"
      SET "healthInsurance" = ${insurance}::"HealthInsurance",
          "fonasaTier" = ${tier}::"FonasaTier"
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

  it('stores the previsión and the tier given on creation', async () => {
    const fonasa = track(
      await service.create({
        ...names(),
        healthInsurance: 'FONASA',
        fonasaTier: 'C',
      }),
    );
    const isapre = track(
      await service.create({ ...names(), healthInsurance: 'ISAPRE' }),
    );

    expect(fonasa).toMatchObject({
      healthInsurance: 'FONASA',
      fonasaTier: 'C',
    });
    expect(isapre).toMatchObject({
      healthInsurance: 'ISAPRE',
      fonasaTier: null,
    });
  });

  it('keeps a patient without a recorded previsión, and records it later', async () => {
    const patient = await legacy();
    expect(patient).toMatchObject({ healthInsurance: null, fonasaTier: null });

    const edited = await service.update(patient.id, {
      healthInsurance: 'FONASA',
      fonasaTier: 'A',
    });
    expect(edited).toMatchObject({
      healthInsurance: 'FONASA',
      fonasaTier: 'A',
    });

    const moved = await service.update(patient.id, {
      healthInsurance: 'DIPRECA',
    });
    expect(moved).toMatchObject({
      healthInsurance: 'DIPRECA',
      fonasaTier: null,
    });
  });

  it('keeps the previsión on other edits and refuses a tier sent alone', async () => {
    const patient = track(
      await service.create({
        ...names(),
        healthInsurance: 'FONASA',
        fonasaTier: 'A',
      }),
    );

    await service.update(patient.id, { lastName: `Kept-${run}` });
    await expect(
      service.update(patient.id, { fonasaTier: 'C' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(
      await prisma.patient.findUniqueOrThrow({
        where: { id: patient.id },
        select: { healthInsurance: true, fonasaTier: true, lastName: true },
      }),
    ).toEqual({
      healthInsurance: 'FONASA',
      fonasaTier: 'A',
      lastName: `Kept-${run}`,
    });
  });

  it.each([
    ['FONASA without a tier', 'FONASA', null],
    ['a tier for another previsión', 'ISAPRE', 'B'],
    ['a tier without a previsión', null, 'B'],
  ])('the database refuses %s', async (_case, insurance, tier) => {
    const patient = await legacy();

    await expect(setRaw(patient.id, insurance, tier)).rejects.toThrow(
      /Patient_fonasaTier_check/,
    );
  });

  it.each([
    ['FONASA with a tier', 'FONASA', 'D'],
    ['another previsión without a tier', 'NONE', null],
    ['no previsión at all', null, null],
  ])('the database accepts %s', async (_case, insurance, tier) => {
    const patient = await legacy();

    await expect(setRaw(patient.id, insurance, tier)).resolves.toBe(1);
  });
});
