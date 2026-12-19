import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../prisma/prisma.service';
import { PatientsService } from './patients.service';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The unique index on `Patient.rut` is the
// real judge, so the error the service translates is the one Prisma raises.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('a repeated patient RUT against a real database', () => {
  const run = randomUUID();
  const rut = (name: string) => `rt-${run}-${name}`;
  const input = (name: string) => ({
    rut: rut(name),
    firstName: 'Rut',
    lastName: 'Fixture',
    dateOfBirth: '1990-01-01',
    sex: 'FEMALE' as const,
    healthInsurance: 'NONE' as const,
  });
  const taken = {
    response: {
      code: 'PATIENT_RUT_TAKEN',
      message: 'A patient with that RUT already exists',
    },
  };
  let prisma: PrismaService;
  let service: PatientsService;

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    service = new PatientsService(prisma);
  });

  afterAll(async () => {
    await prisma.patient.deleteMany({
      where: { rut: { startsWith: `rt-${run}-` } },
    });
    await prisma.$disconnect();
  });

  it('refuses a second patient with the same RUT', async () => {
    await service.create(input('twice'));

    const failure = service.create(input('twice'));

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject(taken);
    expect(await prisma.patient.count({ where: { rut: rut('twice') } })).toBe(
      1,
    );
  });

  it('answers the same when the RUT belongs to a real patient', async () => {
    await prisma.patient.create({
      data: {
        ...input('real'),
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        isSimulated: false,
      },
    });

    const failure = service.create(input('real'));

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject(taken);
  });

  it('lets exactly one of many simultaneous creations win', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => service.create(input('race'))),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(rejected).toHaveLength(5);
    for (const result of rejected)
      expect((result as PromiseRejectedResult).reason).toBeInstanceOf(
        ConflictException,
      );
    expect(await prisma.patient.count({ where: { rut: rut('race') } })).toBe(1);
  });

  it('refuses an update onto the RUT of another patient and keeps the old one', async () => {
    const first = await service.create(input('first'));
    await service.create(input('second'));

    const failure = service.update(first.id, { rut: rut('second') });

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject(taken);
    expect((await service.findOne(first.id)).rut).toBe(rut('first'));
  });

  it('accepts an update that keeps its own RUT or moves to a free one', async () => {
    const patient = await service.create(input('own'));

    await expect(
      service.update(patient.id, { rut: rut('own'), firstName: 'Same' }),
    ).resolves.toMatchObject({ rut: rut('own'), firstName: 'Same' });
    await expect(
      service.update(patient.id, { rut: rut('moved') }),
    ).resolves.toMatchObject({ rut: rut('moved') });
  });
});
