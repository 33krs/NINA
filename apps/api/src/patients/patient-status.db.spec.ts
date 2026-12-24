import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { URL } from 'node:url';
import { PrismaService } from '../prisma/prisma.service';
import { PatientsService } from './patients.service';

// Opt-in like patient-identification.db.spec.ts: a private loopback database
// that already ran `prisma migrate deploy`. The real service and the real
// schema decide, so the status CHECK and the list filters are exercised.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('patient status against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const created: string[] = [];
  let prisma: PrismaService;
  let service: PatientsService;
  let seq = 0;

  // Every patient of this run has the same last name, so a search finds only them.
  const create = async () => {
    const patient = await service.create({
      rut: `st-${run}-${seq++}`,
      firstName: `P${seq}`,
      lastName: `Status-${run}`,
      dateOfBirth: '2026-12-01',
      sex: 'FEMALE',
      healthInsurance: 'NONE',
    });
    created.push(patient.id);
    return patient;
  };
  const ids = async (status?: 'ACTIVE' | 'PASSIVE' | 'ALL') =>
    (await service.findAll({ search: `Status-${run}`, status })).items.map(
      (patient) => patient.id,
    );

  // Without a search the database holds other suites' patients too, so every
  // page is read: the one looked for may not be on the first.
  const listed = async (status?: 'PASSIVE') => {
    const found: string[] = [];
    for (let page = 1; ; page += 1) {
      const { items } = await service.findAll({ status, page });
      if (!items.length) return found;
      found.push(...items.map((patient) => patient.id));
    }
  };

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

  it('creates patients active, with no change time', async () => {
    const patient = await create();

    expect(patient).toMatchObject({ status: 'ACTIVE', statusChangedAt: null });
  });

  it('passivates, hides from the default search and list, and reactivates', async () => {
    const [kept, hidden] = [await create(), await create()];

    const passive = await service.passivate(hidden.id);
    expect(passive.status).toBe('PASSIVE');
    expect(passive.statusChangedAt).toBeInstanceOf(Date);

    // The default search and the status choices.
    expect(await ids()).toEqual(expect.arrayContaining([kept.id]));
    expect(await ids()).not.toContain(hidden.id);
    expect(await ids('PASSIVE')).toEqual([hidden.id]);
    expect(await ids('ALL')).toEqual(
      expect.arrayContaining([kept.id, hidden.id]),
    );
    // The same without a search text, which takes the other query.
    expect(await listed()).not.toContain(hidden.id);
    expect(await listed('PASSIVE')).toContain(hidden.id);
    // A passive patient is still read by id.
    await expect(service.findOne(hidden.id)).resolves.toMatchObject({
      status: 'PASSIVE',
    });

    const back = await service.reactivate(hidden.id);
    expect(back.status).toBe('ACTIVE');
    expect(await ids()).toContain(hidden.id);
  });

  it('is idempotent and keeps the first change time', async () => {
    const patient = await create();
    const first = await service.passivate(patient.id);

    await sleep(20);
    const second = await service.passivate(patient.id);

    expect(second.statusChangedAt).toEqual(first.statusChangedAt);
  });

  it('answers 404 for a real patient', async () => {
    const real = await prisma.patient.create({
      data: {
        rut: `st-${run}-real`,
        firstName: 'Real',
        lastName: `Status-${run}`,
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: false,
      },
    });
    created.push(real.id);

    await expect(service.passivate(real.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      prisma.patient.findUniqueOrThrow({ where: { id: real.id } }),
    ).resolves.toMatchObject({ status: 'ACTIVE' });
  });

  it('the database refuses a passive patient without a change time', async () => {
    const patient = await create();

    await expect(
      prisma.$executeRaw`UPDATE "Patient" SET "status" = 'PASSIVE' WHERE "id" = ${patient.id}`,
    ).rejects.toThrow(/Patient_status_check/);
  });
});
