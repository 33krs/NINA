import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import {
  seedAccount,
  seedProfessional,
} from '../../testing/professional.fixture';
import { InstitutionalCalendarService } from '../institutional-calendar/institutional-calendar.service';
import { AppointmentsService } from './appointments.service';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('the agenda on the days of the institutional calendar', () => {
  const patientId = randomUUID();
  let professionalId: string;
  let adminId: string;
  let prisma: PrismaService;
  let appointments: AppointmentsService;
  let calendar: InstitutionalCalendarService;

  // Days far ahead, so no other suite reserves or blocks on them.
  const DAY = '2041-03-10';
  const refused = {
    status: 409,
    response: { code: 'APPOINTMENT_DAY_BLOCKED' },
  };
  const reserve = (startTime: string) =>
    appointments.reserve({
      patientId,
      professionalId,
      startTime,
      endTime: new Date(Date.parse(startTime) + 30 * 60_000).toISOString(),
      status: 'CONFIRMED',
    });
  const block = (day: string, type: 'GENERAL' | 'PHARMACY' | 'AGENDA') =>
    calendar.block({ day, type, reason: 'Feriado' }, adminId);
  const reserved = () => prisma.appointment.count({ where: { patientId } });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    professionalId = await seedProfessional(prisma, randomUUID());
    adminId = await seedAccount(prisma, randomUUID());
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `day-${patientId}`,
        firstName: 'Synthetic',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        isSimulated: true,
      },
    });
    // The Redis slot lock is not what these tests are about.
    appointments = new AppointmentsService(prisma, {
      acquire: async () => true,
      release: async () => undefined,
    } as never);
    calendar = new InstitutionalCalendarService(prisma);
  });

  afterEach(async () => {
    await prisma.calendarBlock.deleteMany({ where: { blockedById: adminId } });
    await prisma.appointment.deleteMany({ where: { patientId } });
  });

  afterAll(() => prisma?.$disconnect());

  it.each(['GENERAL', 'AGENDA'] as const)(
    'refuses a new appointment on a %s day and writes nothing',
    async (type) => {
      await block(DAY, type);
      await expect(reserve(`${DAY}T12:00:00.000Z`)).rejects.toMatchObject(
        refused,
      );
      expect(await reserved()).toBe(0);
    },
  );

  it('keeps the agenda open on a pharmacy block and after an unblock', async () => {
    await block(DAY, 'PHARMACY');
    await reserve(`${DAY}T12:00:00.000Z`);
    const next = '2041-03-11';
    const { id } = await block(next, 'AGENDA');
    await calendar.unblock(id, adminId);
    await reserve(`${next}T12:00:00.000Z`);
    expect(await reserved()).toBe(2);
  });

  it('takes the day of an appointment from the Chile clock', async () => {
    await block(DAY, 'AGENDA');
    // 22:00 of the blocked day in Chile, already the next one in UTC.
    await expect(reserve('2041-03-11T01:00:00.000Z')).rejects.toMatchObject(
      refused,
    );
    await reserve('2041-03-11T12:00:00.000Z');
    expect(await reserved()).toBe(1);
  });

  describe('reserving and blocking the same day', () => {
    const lock = `calendar:day:${DAY}`;

    it('waits for a block being written and then refuses', async () => {
      let settled = false;
      let attempt!: Promise<unknown>;
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock(hashtextextended(${lock}, 0))`;
        await tx.calendarBlock.create({
          data: {
            day: new Date(DAY),
            type: 'AGENDA',
            reason: 'Feriado',
            blockedById: adminId,
          },
        });
        attempt = reserve(`${DAY}T12:00:00.000Z`);
        void attempt.catch(() => undefined).finally(() => (settled = true));
        await delay(300);
        expect(settled).toBe(false);
      });
      await expect(attempt).rejects.toMatchObject(refused);
    });

    it('makes a block wait for a reservation in flight, not another reservation', async () => {
      let settled = false;
      let blocking!: Promise<unknown>;
      await prisma.$transaction(async (tx) => {
        // What a reservation holds until it commits.
        await tx.$queryRaw`SELECT 1 AS "locked" FROM pg_advisory_xact_lock_shared(hashtextextended(${lock}, 0))`;
        await reserve(`${DAY}T13:00:00.000Z`);
        blocking = block(DAY, 'AGENDA');
        void blocking.catch(() => undefined).finally(() => (settled = true));
        await delay(300);
        expect(settled).toBe(false);
      });
      await expect(blocking).resolves.toMatchObject({ day: DAY });
    });
  });

  it('tells how many appointments each day has in the calendar', async () => {
    const day = '2041-03-20';
    await reserve(`${day}T12:00:00.000Z`);
    await reserve('2041-03-21T01:00:00.000Z');
    const cancelled = await reserve(`${day}T14:00:00.000Z`);
    await appointments.cancel(cancelled.id);
    // A real patient cannot reserve here; their row behaves as absent.
    const real = await prisma.patient.create({
      data: {
        rut: `day-real-${randomUUID()}`,
        firstName: 'Real',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        isSimulated: false,
      },
    });
    await prisma.appointment.create({
      data: {
        patientId: real.id,
        professionalId,
        startTime: new Date(`${day}T15:00:00.000Z`),
        endTime: new Date(`${day}T15:30:00.000Z`),
        status: 'CONFIRMED',
      },
    });
    try {
      expect(
        (await calendar.read({ from: day, to: day })).appointments,
      ).toEqual([{ day, count: 2 }]);
    } finally {
      await prisma.appointment.deleteMany({ where: { patientId: real.id } });
      await prisma.patient.delete({ where: { id: real.id } });
    }
  });
});
