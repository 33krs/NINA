import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { Prisma, PrismaClient, type AppointmentStatus } from '@prisma/client';
import { seedProfessional } from '../../testing/professional.fixture';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. It talks to the database directly (no
// Redis, no HTTP), so the unique index is the only arbiter of the slot.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('appointment slot index against a real database (decision D9)', () => {
  const run = randomUUID();
  const patientId = randomUUID();
  const professional = (name: string) =>
    seedProfessional(prisma, `d9-${run}-${name}`);
  const slot = (start: string, end = '10:30') => ({
    startTime: new Date(`2035-02-01T${start}:00Z`),
    endTime: new Date(`2035-02-01T${end}:00Z`),
  });
  let prisma: PrismaClient;

  const reserve = (
    professionalId: string,
    times: ReturnType<typeof slot>,
    status: AppointmentStatus,
  ) =>
    prisma.appointment.create({
      data: { patientId, professionalId, status, ...times },
    });
  const failure = async (action: () => Promise<unknown>) =>
    action().then(
      () => undefined,
      (error: unknown) => error,
    );
  // The shape appointments.service.ts relies on (isExactSlotCollision).
  const collision = {
    code: 'P2002',
    meta: {
      modelName: 'Appointment',
      target: ['professionalId', 'startTime', 'endTime'],
    },
  };
  const isCollision = (error: unknown) =>
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === collision.code &&
    JSON.stringify(error.meta) === JSON.stringify(collision.meta);

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: url });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `d9-${run}`,
        firstName: 'Slot',
        lastName: 'Index',
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        isSimulated: true,
      },
    });
  });

  afterAll(async () => {
    await prisma.encounter.deleteMany({ where: { patientId } });
    await prisma.appointment.deleteMany({ where: { patientId } });
    await prisma.patient.delete({ where: { id: patientId } });
    await prisma.$disconnect();
  });

  // S2
  const pairs: Array<[AppointmentStatus, AppointmentStatus]> = [
    ['PENDING', 'PENDING'],
    ['PENDING', 'CONFIRMED'],
    ['CONFIRMED', 'PENDING'],
    ['CONFIRMED', 'CONFIRMED'],
  ];
  for (const [first, second] of pairs) {
    it(`a ${first} appointment still blocks a second ${second} one on its exact slot, with the P2002 shape the service reads`, async () => {
      const prof = await professional(`dup-${first}-${second}`);
      await reserve(prof, slot('10:00'), first);
      const error = await failure(() => reserve(prof, slot('10:00'), second));
      expect(isCollision(error)).toBe(true);
    });
  }

  // S2 boundary
  it('does not block slots that differ in one component', async () => {
    const prof = await professional('boundary');
    await reserve(prof, slot('10:00'), 'PENDING');
    await reserve(prof, slot('10:00', '10:45'), 'PENDING');
    await reserve(prof, slot('09:50'), 'PENDING');
    await reserve(
      await professional('boundary-other'),
      slot('10:00'),
      'PENDING',
    );
    expect(
      await prisma.appointment.count({ where: { professionalId: prof } }),
    ).toBe(3);
  });

  // S1 and S3
  it('lets a cancelled appointment keep its row and its encounter while the slot is reserved again', async () => {
    const prof = await professional('freed');
    const first = await reserve(prof, slot('11:00', '11:30'), 'PENDING');
    const encounter = await prisma.encounter.create({
      data: {
        patientId,
        appointmentId: first.id,
        professionalId: prof,
        date: first.startTime,
        status: 'SCHEDULED',
      },
    });
    await prisma.appointment.update({
      where: { id: first.id },
      data: { status: 'CANCELLED' },
    });

    await reserve(prof, slot('11:00', '11:30'), 'CONFIRMED');
    expect(
      isCollision(
        await failure(() => reserve(prof, slot('11:00', '11:30'), 'PENDING')),
      ),
    ).toBe(true);
    const rows = await prisma.appointment.findMany({
      where: { professionalId: prof },
      select: { id: true, status: true },
    });
    expect(rows.map((row) => row.status).sort()).toEqual([
      'CANCELLED',
      'CONFIRMED',
    ]);
    expect(
      (await prisma.encounter.findUnique({ where: { id: encounter.id } }))
        ?.appointmentId,
    ).toBe(first.id);
  });

  // S1: any number of cancelled rows share a slot; S2: none can be revived onto a live one
  it('lets cancelled appointments share a slot but rejects reviving one onto an occupied slot', async () => {
    const prof = await professional('revive');
    const a = await reserve(prof, slot('12:00', '12:30'), 'CANCELLED');
    const b = await reserve(prof, slot('12:00', '12:30'), 'CANCELLED');
    const live = await reserve(prof, slot('12:00', '12:30'), 'PENDING');
    // A row created as CANCELLED never holds the slot, even beside a live one.
    await reserve(prof, slot('12:00', '12:30'), 'CANCELLED');

    const blocked = await failure(() =>
      prisma.appointment.update({
        where: { id: a.id },
        data: { status: 'CONFIRMED' },
      }),
    );
    expect(isCollision(blocked)).toBe(true);
    expect(
      (await prisma.appointment.findUnique({ where: { id: a.id } }))?.status,
    ).toBe('CANCELLED');

    await prisma.appointment.update({
      where: { id: live.id },
      data: { status: 'CANCELLED' },
    });
    await prisma.appointment.update({
      where: { id: a.id },
      data: { status: 'CONFIRMED' },
    });
    expect(
      isCollision(
        await failure(() =>
          prisma.appointment.update({
            where: { id: b.id },
            data: { status: 'PENDING' },
          }),
        ),
      ),
    ).toBe(true);
  });

  // S2 under concurrency: the index alone, no lock in front of it
  it('lets exactly one of many parallel reservations of one slot win, round after round', async () => {
    for (let round = 0; round < 20; round++) {
      const prof = await professional(`race-${round}`);
      const settled = await Promise.allSettled(
        Array.from({ length: 10 }, () =>
          reserve(
            prof,
            slot('13:00', '13:30'),
            round % 2 ? 'PENDING' : 'CONFIRMED',
          ),
        ),
      );
      const rejected = settled.filter(
        (result): result is PromiseRejectedResult =>
          result.status === 'rejected',
      );
      expect(settled.length - rejected.length).toBe(1);
      expect(rejected.every((result) => isCollision(result.reason))).toBe(true);
    }
  });
});
