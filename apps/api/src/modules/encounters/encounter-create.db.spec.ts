import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { EncounterStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { EncountersService } from './encounters.service';
import { seedProfessional } from '../../testing/professional.fixture';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. One appointment, one encounter, and none
// on a cancelled appointment, read from the rows the service really leaves.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('creating an encounter against a real database', () => {
  const run = randomUUID();
  const simulatedId = randomUUID();
  const realId = randomUUID();
  const recordedById = randomUUID();
  const professional = (name: string) =>
    seedProfessional(prisma, `ec-${run}-${name}`);
  let prisma: PrismaService;
  let service: EncountersService;
  const ids: Record<string, string> = {};

  const input = (appointmentId: string) => ({
    appointmentId,
    status: EncounterStatus.IN_PROGRESS,
    soapSubjective: 'Headache',
  });
  const encountersOf = (appointmentId: string) =>
    prisma.encounter.count({ where: { appointmentId } });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    service = new EncountersService(prisma);
    await prisma.user.create({
      data: {
        id: recordedById,
        username: `rec${recordedById.replaceAll('-', '').slice(0, 24)}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    const patient = (id: string, isSimulated: boolean) =>
      prisma.patient.create({
        data: {
          id,
          rut: `ec-${run}-${id}`,
          firstName: 'Encounter',
          lastName: 'Fixture',
          dateOfBirth: new Date('1990-01-01T00:00:00Z'),
          isSimulated,
        },
      });
    await patient(simulatedId, true);
    await patient(realId, false);
    // Each appointment has its own professional: the exact slot is unique among
    // those that are not cancelled.
    const appointment = async (
      name: string,
      patientId: string,
      status: 'PENDING' | 'CONFIRMED' | 'CANCELLED',
    ) => {
      const startTime = new Date('2035-05-01T09:00:00Z');
      const created = await prisma.appointment.create({
        data: {
          patientId,
          professionalId: await professional(name),
          startTime,
          endTime: new Date(startTime.getTime() + 30 * 60 * 1000),
          status,
        },
      });
      ids[name] = created.id;
    };
    await appointment('open', simulatedId, 'CONFIRMED');
    await appointment('pending', simulatedId, 'PENDING');
    await appointment('cancelled', simulatedId, 'CANCELLED');
    await appointment('race', simulatedId, 'CONFIRMED');
    await appointment('real', realId, 'CONFIRMED');
    await appointment('real-cancelled', realId, 'CANCELLED');
  });

  afterAll(async () => {
    await prisma.encounter.deleteMany({
      where: { patient: { rut: { startsWith: `ec-${run}-` } } },
    });
    await prisma.appointment.deleteMany({
      where: { patientId: { in: [simulatedId, realId] } },
    });
    await prisma.patient.deleteMany({
      where: { rut: { startsWith: `ec-${run}-` } },
    });
    await prisma.$disconnect();
  });

  it.each(['open', 'pending'])(
    'creates an encounter on the %s appointment',
    async (name) => {
      const created = await service.create(input(ids[name]), recordedById);

      expect(created).toMatchObject({
        appointmentId: ids[name],
        patientId: simulatedId,
        status: 'IN_PROGRESS',
        soapSubjective: 'Headache',
        // The account that wrote it, not the professional of the appointment.
        recordedById,
      });
      expect(await encountersOf(ids[name])).toBe(1);
    },
  );

  it('answers 409 and writes nothing when the appointment already has an encounter', async () => {
    const failure = service.create(input(ids.open), recordedById);

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject({
      response: { code: 'ENCOUNTER_ALREADY_RECORDED' },
    });
    expect(await encountersOf(ids.open)).toBe(1);
  });

  // A service whose reads of "does it have an encounter yet" all wait until
  // `size` of them were made. Requests that start together do not reliably
  // overlap (the first can write before the others read), so this holds each one
  // between its read and its write: all of them see "none", as in a real race.
  const racing = (size: number) => {
    let reads = 0;
    let release!: () => void;
    const everyoneRead = new Promise<void>((resolve) => (release = resolve));
    const encounter = new Proxy(prisma.encounter, {
      get(target, property) {
        const member: unknown = Reflect.get(target, property);
        if (property !== 'findFirst' || typeof member !== 'function')
          return typeof member === 'function' ? member.bind(target) : member;
        return async (args: unknown) => {
          const found: unknown = await member.call(target, args);
          if (++reads === size) release();
          await everyoneRead;
          return found;
        };
      },
    });
    return new EncountersService({
      appointment: prisma.appointment,
      patient: prisma.patient,
      encounter,
      // The write runs in a real transaction, with the patient's row lock.
      $transaction: prisma.$transaction.bind(prisma),
    } as unknown as PrismaService);
  };

  // Every request reads "no encounter yet" before any of them writes, so only
  // the partial unique index can leave exactly one.
  it('leaves one encounter when six requests race for the same appointment', async () => {
    const together = racing(6);
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        together.create(input(ids.race), recordedById),
      ),
    );

    const rejected = results.filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(rejected).toHaveLength(5);
    for (const { reason } of rejected) {
      expect(reason).toBeInstanceOf(ConflictException);
      expect(reason).toMatchObject({
        response: {
          code: 'ENCOUNTER_ALREADY_RECORDED',
          message: 'That appointment already has an encounter',
        },
      });
    }
    expect(await encountersOf(ids.race)).toBe(1);
  });

  it('answers 409 and writes nothing on a cancelled appointment', async () => {
    const failure = service.create(input(ids.cancelled), recordedById);

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject({
      response: { code: 'APPOINTMENT_CANCELLED' },
    });
    expect(await encountersOf(ids.cancelled)).toBe(0);
  });

  it('keeps the appointments of a real patient as not found, cancelled or not', async () => {
    for (const name of ['real', 'real-cancelled']) {
      const failure = service.create(input(ids[name]), recordedById);

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'APPOINTMENT_NOT_FOUND' },
      });
      expect(await encountersOf(ids[name])).toBe(0);
    }
  });

  it('records nothing for the appointment of a deactivated professional', async () => {
    const startTime = new Date('2035-05-02T09:00:00Z');
    const professionalId = await professional('inactive');
    const { id } = await prisma.appointment.create({
      data: {
        patientId: simulatedId,
        professionalId,
        startTime,
        endTime: new Date(startTime.getTime() + 30 * 60 * 1000),
        status: 'CONFIRMED',
      },
    });
    await prisma.professional.update({
      where: { id: professionalId },
      data: { isActive: false },
    });

    await expect(service.create(input(id), recordedById)).rejects.toMatchObject(
      {
        response: { code: 'PROFESSIONAL_NOT_FOUND' },
      },
    );
    expect(await encountersOf(id)).toBe(0);
  });

  it('waits for a deactivation in flight and then records nothing', async () => {
    const startTime = new Date('2035-05-03T09:00:00Z');
    const professionalId = await professional('deactivating');
    const { id } = await prisma.appointment.create({
      data: {
        patientId: simulatedId,
        professionalId,
        startTime,
        endTime: new Date(startTime.getTime() + 30 * 60 * 1000),
        status: 'CONFIRMED',
      },
    });
    let held!: () => void;
    const holding = new Promise<void>((resolve) => (held = resolve));
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    const deactivation = prisma.$transaction(async (tx) => {
      await tx.professional.update({
        where: { id: professionalId },
        data: { isActive: false },
      });
      held();
      await released;
    });
    await holding;
    const refused = expect(
      service.create(input(id), recordedById),
    ).rejects.toMatchObject({
      response: { code: 'PROFESSIONAL_NOT_FOUND' },
    });
    void delay(300).then(release);
    await refused;
    await deactivation;
    expect(await encountersOf(id)).toBe(0);
  });
});
