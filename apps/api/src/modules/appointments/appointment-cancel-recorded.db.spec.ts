import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { EncounterStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { seedProfessional } from '../../testing/professional.fixture';
import { EncountersService } from '../encounters/encounters.service';
import { AppointmentsService } from './appointments.service';

// Opt-in like the other database specs.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('an appointment with an encounter cannot be cancelled', () => {
  const patientId = randomUUID();
  const recordedById = randomUUID();
  let prisma: PrismaService;
  let appointments: AppointmentsService;
  let encounters: EncountersService;

  const recorded = {
    status: 409,
    response: { code: 'ENCOUNTER_ALREADY_RECORDED' },
  };
  /** A new appointment, each with its own professional: slots never collide. */
  const appointment = async () => {
    const startTime = new Date('2042-04-07T12:00:00Z');
    const created = await prisma.appointment.create({
      data: {
        patientId,
        professionalId: await seedProfessional(prisma, randomUUID()),
        startTime,
        endTime: new Date(startTime.getTime() + 30 * 60_000),
        status: 'CONFIRMED',
      },
    });
    return created.id;
  };
  const record = (appointmentId: string) =>
    encounters.create(
      { appointmentId, status: EncounterStatus.IN_PROGRESS },
      recordedById,
    );
  const stateOf = async (id: string) => ({
    status: (await prisma.appointment.findUniqueOrThrow({ where: { id } }))
      .status,
    encounters: await prisma.encounter.count({ where: { appointmentId: id } }),
  });

  /**
   * Runs `during` while a transaction of its own holds what `hold` locked, so
   * two requests meet in a known order.
   */
  async function whileHeld(
    hold: (tx: Prisma.TransactionClient) => Promise<unknown>,
    during: () => Promise<unknown>,
  ) {
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const taken = new Promise<void>((resolve) => (locked = resolve));
    const holder = prisma.$transaction(async (tx) => {
      await hold(tx);
      locked();
      await released;
    });
    await taken;
    try {
      await during();
    } finally {
      release();
      await holder;
    }
  }

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: recordedById,
        username: `rec${recordedById.replaceAll('-', '').slice(0, 24)}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `rec-${patientId}`,
        firstName: 'Synthetic',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        isSimulated: true,
      },
    });
    // Cancelling takes no Redis slot lock.
    appointments = new AppointmentsService(prisma, {} as never);
    encounters = new EncountersService(prisma);
  });

  afterAll(async () => {
    await prisma.encounter.deleteMany({ where: { patientId } });
    await prisma.appointment.deleteMany({ where: { patientId } });
    await prisma.patient.delete({ where: { id: patientId } });
    await prisma.$disconnect();
  });

  it('refuses to cancel an attended appointment', async () => {
    const id = await appointment();
    await record(id);

    await expect(appointments.cancel(id)).rejects.toMatchObject(recorded);
    expect(await stateOf(id)).toEqual({ status: 'CONFIRMED', encounters: 1 });
  });

  it('waits for an encounter being written, and then refuses', async () => {
    const id = await appointment();
    let cancelled!: Promise<unknown>;

    await whileHeld(
      async (tx) => {
        const row = await tx.appointment.findUniqueOrThrow({ where: { id } });
        await tx.$queryRaw`SELECT 1 FROM "Appointment" WHERE "id" = ${id} FOR SHARE`;
        await tx.encounter.create({
          data: {
            appointmentId: id,
            patientId,
            professionalId: row.professionalId,
            date: row.startTime,
            status: EncounterStatus.IN_PROGRESS,
          },
        });
      },
      async () => {
        cancelled = appointments.cancel(id);
        cancelled.catch(() => undefined);
        await delay(300);
      },
    );

    await expect(cancelled).rejects.toMatchObject(recorded);
    expect(await stateOf(id)).toEqual({ status: 'CONFIRMED', encounters: 1 });
  });

  it('writes no encounter when a cancellation gets there first', async () => {
    const id = await appointment();
    let recording!: Promise<unknown>;

    // The patient's row holds the encounter after it has checked the
    // appointment and before it writes; a cancellation does not need that row.
    await whileHeld(
      (tx) =>
        tx.$queryRaw`SELECT 1 FROM "Patient" WHERE "id" = ${patientId} FOR UPDATE`,
      async () => {
        recording = record(id);
        recording.catch(() => undefined);
        await delay(300);
        await appointments.cancel(id);
      },
    );

    await expect(recording).rejects.toMatchObject({
      status: 409,
      response: { code: 'APPOINTMENT_CANCELLED' },
    });
    expect(await stateOf(id)).toEqual({ status: 'CANCELLED', encounters: 0 });
  });
});
