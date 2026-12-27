import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { EncounterStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { HealthControlsService } from './health-controls.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like vital-signs.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`. The real service and the real schema decide, so
// the CHECKs and the composite foreign key are exercised.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('health controls against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const simulatedId = randomUUID();
  const realId = randomUUID();
  const actorId = randomUUID();
  const answers = { performedBy: 'NURSE', observations: 'Sin novedades' };
  let prisma: PrismaService;
  let service: HealthControlsService;

  const encounter = (status: EncounterStatus) =>
    prisma.encounter.create({
      data: {
        patientId: simulatedId,
        professionalId: professionalIdOf(`hc-${run}`),
        date: new Date('2035-03-01T10:00:00Z'),
        status,
      },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `hc-${run}`);
    await prisma.$connect();
    service = new HealthControlsService(prisma);
    await prisma.user.create({
      data: {
        id: actorId,
        username: `hc${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    for (const [id, isSimulated] of [
      [simulatedId, true],
      [realId, false],
    ] as const)
      await prisma.patient.create({
        data: {
          id,
          rut: `hc-${run}-${isSimulated ? 's' : 'r'}`,
          firstName: 'Health',
          lastName: 'Control',
          dateOfBirth: new Date('1990-01-01'),
          isSimulated,
        },
      });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.healthControlRecord.deleteMany({
      where: { patientId: { in: [simulatedId, realId] } },
    });
    await prisma.encounter.deleteMany({
      where: { professionalId: professionalIdOf(`hc-${run}`) },
    });
    await prisma.patient.deleteMany({
      where: { id: { in: [simulatedId, realId] } },
    });
    await prisma.user.deleteMany({ where: { id: actorId } });
    await prisma.$disconnect();
  });

  it('stores the answers as JSON and lists them newest first with the derived score', async () => {
    // An older record, inserted directly: two records in the same millisecond
    // would tie on recordedAt and fall back to the random id order.
    await prisma.healthControlRecord.create({
      data: {
        patientId: simulatedId,
        recordedById: actorId,
        recordedAt: new Date('2020-01-01T00:00:00Z'),
        definitionId: 'practice-adult',
        definitionVersion: 1,
        answers: { smoker: false, physicalActivity: 'REGULAR' },
      },
    });
    const latest = await service.record(
      simulatedId,
      {
        definitionId: 'general-control',
        answers,
      },
      actorId,
    );

    const page = await service.listForPatient(simulatedId);

    expect(page.items[0]).toMatchObject({
      id: latest.id,
      definitionVersion: 1,
      answers,
      score: null,
    });
    expect(page.items[1]).toMatchObject({
      title: 'Control de práctica: adulto',
      fields: expect.arrayContaining([
        expect.objectContaining({ key: 'smoker' }),
      ]),
      score: { value: 0, code: 'LOW' },
    });
    expect(page.meta.total).toBe(2);
  });

  it('links a record to an open encounter and refuses a completed one', async () => {
    const open = await encounter(EncounterStatus.IN_PROGRESS);
    const done = await encounter(EncounterStatus.COMPLETED);

    await expect(
      service.record(
        simulatedId,
        { definitionId: 'general-control', encounterId: open.id, answers },
        actorId,
      ),
    ).resolves.toMatchObject({ encounterId: open.id });
    await expect(
      service.record(
        simulatedId,
        { definitionId: 'general-control', encounterId: done.id, answers },
        actorId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('answers a real patient as not found', async () => {
    await expect(
      service.record(
        realId,
        { definitionId: 'general-control', answers },
        actorId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('the database itself refuses a record of a real patient', async () => {
    const data = {
      patientId: realId,
      recordedById: actorId,
      definitionId: 'general-control',
      definitionVersion: 1,
      answers,
    };
    await expect(prisma.healthControlRecord.create({ data })).rejects.toThrow();
    await expect(
      prisma.healthControlRecord.create({
        data: { ...data, patientSimulated: false },
      }),
    ).rejects.toThrow(/patientSimulated_check|constraint/i);
  });

  it('the database refuses answers that are not an object and a version below 1', async () => {
    const data = {
      patientId: simulatedId,
      recordedById: actorId,
      definitionId: 'general-control',
      definitionVersion: 1,
      answers,
    };
    await expect(
      prisma.healthControlRecord.create({
        data: { ...data, answers: ['not', 'an', 'object'] },
      }),
    ).rejects.toThrow(/answers_check|constraint/i);
    await expect(
      prisma.healthControlRecord.create({
        data: { ...data, definitionVersion: 0 },
      }),
    ).rejects.toThrow(/definitionVersion_check|constraint/i);
  });
});
