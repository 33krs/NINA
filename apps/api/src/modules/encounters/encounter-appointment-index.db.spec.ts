import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { Prisma, PrismaClient } from '@prisma/client';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. It talks to the database directly (no
// service, no HTTP), so the partial unique index is the only arbiter.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('encounter index per appointment against a real database', () => {
  const run = randomUUID();
  const patientId = randomUUID();
  const professionalId = professionalIdOf(`ei-${run}`);
  let prisma: PrismaClient;
  let minute = 0;

  // Each appointment gets its own slot: the exact slot is unique among those
  // that are not cancelled.
  const appointment = () => {
    const startTime = new Date(Date.UTC(2035, 5, 1, 8, minute++ * 30));
    return prisma.appointment.create({
      data: {
        patientId,
        professionalId,
        startTime,
        endTime: new Date(startTime.getTime() + 30 * 60 * 1000),
        status: 'CONFIRMED',
      },
    });
  };
  const encounter = (appointmentId: string | null) =>
    prisma.encounter.create({
      data: {
        patientId,
        professionalId,
        appointmentId,
        date: new Date('2035-06-01T08:00:00Z'),
        status: 'SCHEDULED',
      },
    });
  const failure = async (action: () => Promise<unknown>) =>
    action().then(
      () => undefined,
      (error: unknown) => error,
    );
  // The shape encounters.service.ts relies on (isRecordedAppointment).
  const violation = {
    code: 'P2002',
    meta: { modelName: 'Encounter', target: ['appointmentId'] },
  };
  const isViolation = (error: unknown) =>
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === violation.code &&
    JSON.stringify(error.meta) === JSON.stringify(violation.meta);

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: url });
    await seedProfessional(prisma, `ei-${run}`);
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: professionalIdOf(`ei-${run}`),
        firstName: 'Encounter',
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

  it('rejects a second encounter on the same appointment, with the P2002 shape the service reads', async () => {
    const { id } = await appointment();
    await encounter(id);

    const error = await failure(() => encounter(id));

    expect(isViolation(error)).toBe(true);
    expect(await prisma.encounter.count({ where: { appointmentId: id } })).toBe(
      1,
    );
  });

  it('allows one encounter on each of several appointments', async () => {
    const first = await appointment();
    const second = await appointment();
    await encounter(first.id);
    await encounter(second.id);

    expect(
      await prisma.encounter.count({
        where: { appointmentId: { in: [first.id, second.id] } },
      }),
    ).toBe(2);
  });

  it('does not limit the encounters that have no appointment', async () => {
    await encounter(null);
    await encounter(null);

    expect(
      await prisma.encounter.count({
        where: { patientId, appointmentId: null },
      }),
    ).toBeGreaterThanOrEqual(2);
  });

  it('unlinks the encounters of deleted appointments without tripping the index', async () => {
    const first = await appointment();
    const second = await appointment();
    const kept = [await encounter(first.id), await encounter(second.id)];

    await prisma.appointment.deleteMany({
      where: { id: { in: [first.id, second.id] } },
    });

    const rows = await prisma.encounter.findMany({
      where: { id: { in: kept.map((row) => row.id) } },
      select: { appointmentId: true },
    });
    expect(rows).toEqual([{ appointmentId: null }, { appointmentId: null }]);
  });
});
