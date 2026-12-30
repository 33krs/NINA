import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { EncounterStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { VitalSignsService } from './vital-signs.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like encounter-update.db.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The real service and the real schema
// decide, so the CHECK, the composite foreign key and FOR SHARE are exercised.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('vital signs against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const simulatedId = randomUUID();
  const realId = randomUUID();
  const actorId = randomUUID();
  let prisma: PrismaService;
  let service: VitalSignsService;

  const encounter = (status: EncounterStatus, patientId = simulatedId) =>
    prisma.encounter.create({
      data: {
        patientId,
        professionalId: professionalIdOf(`vs-${run}`),
        date: new Date('2035-03-01T10:00:00Z'),
        status,
      },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `vs-${run}`);
    await prisma.$connect();
    service = new VitalSignsService(prisma);
    await prisma.user.create({
      data: {
        id: actorId,
        username: `vs${run}`,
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
          rut: `vs-${run}-${isSimulated ? 's' : 'r'}`,
          firstName: 'Vital',
          lastName: 'Signs',
          dateOfBirth: new Date('1990-01-01'),
          isSimulated,
        },
      });
  });

  afterAll(async () => {
    if (!prisma) return;
    await prisma.vitalSignsReading.deleteMany({
      where: { patientId: { in: [simulatedId, realId] } },
    });
    await prisma.encounter.deleteMany({
      where: { professionalId: professionalIdOf(`vs-${run}`) },
    });
    await prisma.patient.deleteMany({
      where: { id: { in: [simulatedId, realId] } },
    });
    await prisma.user.deleteMany({ where: { id: actorId } });
    await prisma.$disconnect();
  });

  it('stores a reading and lists it newest first with its derived values', async () => {
    // An older reading, inserted directly: two readings in the same millisecond
    // would tie on recordedAt and fall back to the random id order.
    await prisma.vitalSignsReading.create({
      data: {
        patientId: simulatedId,
        recordedById: actorId,
        recordedAt: new Date('2020-01-01T00:00:00Z'),
        heartRateBpm: 70,
      },
    });
    const latest = await service.record(
      simulatedId,
      {
        weightKg: 70.25,
        heightCm: 175.5,
        headCircumferenceCm: 55.5,
        temperatureC: 38.4,
        temperatureSite: 'RECTAL',
      },
      actorId,
    );

    const page = await service.listForPatient(simulatedId);

    expect(page.items[0]).toMatchObject({
      id: latest.id,
      weightKg: 70.25,
      heightCm: 175.5,
      headCircumferenceCm: 55.5,
      temperatureC: 38.4,
      temperatureSite: 'RECTAL',
      bmi: 22.8,
      alerts: ['FEVER'],
    });
    expect(page.items[1]).toMatchObject({
      heartRateBpm: 70,
      headCircumferenceCm: null,
      bmi: null,
    });
    expect(page.meta.total).toBe(2);
  });

  it('links a reading to an open encounter and refuses a completed one', async () => {
    const open = await encounter(EncounterStatus.IN_PROGRESS);
    const done = await encounter(EncounterStatus.COMPLETED);

    const linked = await service.record(
      simulatedId,
      { encounterId: open.id, oxygenSaturationPct: 88 },
      actorId,
    );
    expect(linked).toMatchObject({
      encounterId: open.id,
      alerts: ['LOW_OXYGEN_SATURATION'],
    });
    await expect(
      service.record(
        simulatedId,
        { encounterId: done.id, heartRateBpm: 70 },
        actorId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("refuses another patient's encounter as not found", async () => {
    const foreign = await encounter(EncounterStatus.IN_PROGRESS, realId);

    await expect(
      service.record(
        simulatedId,
        { encounterId: foreign.id, heartRateBpm: 70 },
        actorId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers a real patient as not found', async () => {
    await expect(
      service.record(realId, { heartRateBpm: 70 }, actorId),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('the database itself refuses a reading of a real patient', async () => {
    await expect(
      prisma.vitalSignsReading.create({
        data: { patientId: realId, recordedById: actorId, heartRateBpm: 70 },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.vitalSignsReading.create({
        data: {
          patientId: realId,
          patientSimulated: false,
          recordedById: actorId,
          heartRateBpm: 70,
        },
      }),
    ).rejects.toThrow(/patientSimulated_check|constraint/i);
  });

  it('holds a concurrent completion until the reading is stored', async () => {
    const open = await encounter(EncounterStatus.IN_PROGRESS);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let completedAt = 0;
    let insertedAt = 0;

    const recording = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "Encounter" WHERE "id" = ${open.id} FOR SHARE`;
      await held;
      await tx.vitalSignsReading.create({
        data: {
          patientId: simulatedId,
          encounterId: open.id,
          recordedById: actorId,
          heartRateBpm: 80,
        },
      });
      insertedAt = Date.now();
    });
    const completing = (async () => {
      await delay(100);
      await prisma.encounter.update({
        where: { id: open.id },
        data: { status: EncounterStatus.COMPLETED },
      });
      completedAt = Date.now();
    })();
    await delay(400);
    expect(completedAt).toBe(0);
    release();
    await Promise.all([recording, completing]);

    expect(insertedAt).toBeGreaterThan(0);
    expect(completedAt).toBeGreaterThanOrEqual(insertedAt);
  });
});
