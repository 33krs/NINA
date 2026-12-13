import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../prisma/prisma.service';
import { PatientsService } from './patients.service';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The family link is a composite foreign
// key, so the read is proved against the real relation.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('patient detail against a real database', () => {
  const run = randomUUID();
  const familyId = randomUUID();
  const withFamilyId = randomUUID();
  const withoutFamilyId = randomUUID();
  const realId = randomUUID();
  let prisma: PrismaService;
  let service: PatientsService;

  const patient = (id: string, isSimulated: boolean, linked?: string) =>
    prisma.patient.create({
      data: {
        id,
        rut: `pd-${run}-${id}`,
        firstName: 'Detail',
        lastName: 'Fixture',
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        isSimulated,
        familyId: linked,
      },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    service = new PatientsService(prisma);
    await prisma.family.create({
      data: {
        id: familyId,
        code: `pd-${run}`,
        address: 'Calle Falsa 123',
        socialRiskLevel: 2,
        isSimulated: true,
      },
    });
    await patient(withFamilyId, true, familyId);
    await patient(withoutFamilyId, true);
    await patient(realId, false);
  });

  afterAll(async () => {
    await prisma.patient.deleteMany({
      where: { rut: { startsWith: `pd-${run}-` } },
    });
    await prisma.family.deleteMany({ where: { code: `pd-${run}` } });
    await prisma.$disconnect();
  });

  it('reads the linked family with only its four public fields', async () => {
    const result = await service.findOne(withFamilyId);

    expect(result.family).toEqual({
      id: familyId,
      code: `pd-${run}`,
      address: 'Calle Falsa 123',
      socialRiskLevel: 2,
    });
    expect(result.familyId).toBe(familyId);
  });

  it('answers a null family for a patient without one', async () => {
    const result = await service.findOne(withoutFamilyId);

    expect(result.family).toBeNull();
  });

  it('answers 404 for a real patient', async () => {
    await expect(service.findOne(realId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
