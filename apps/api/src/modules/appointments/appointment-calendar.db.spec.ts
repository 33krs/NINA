import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentsService } from './appointments.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The calendar cap is checked on real rows.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('appointment calendar cap against a real database', () => {
  const run = randomUUID();
  const patientId = randomUUID();
  const professionalId = professionalIdOf(`cal-${run}`);
  const BASE = Date.UTC(2035, 5, 1);
  const MINUTE = 60_000;
  const at = (minute: number) => new Date(BASE + minute * MINUTE);
  const window = (fromMinute: number, toMinute: number) => ({
    professionalId,
    from: at(fromMinute).toISOString(),
    to: at(toMinute).toISOString(),
  });
  let prisma: PrismaService;
  let service: AppointmentsService;

  // Distinct one-minute slots, so the partial unique index never objects.
  const slot = (minute: number) => ({
    patientId,
    professionalId,
    startTime: at(minute),
    endTime: new Date(at(minute).getTime() + 30_000),
    status: 'CONFIRMED' as const,
  });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `cal-${run}`);
    // `list` never touches the reservation lock.
    service = new AppointmentsService(prisma, undefined as never);
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: professionalIdOf(`cal-${run}`),
        firstName: 'Calendar',
        lastName: 'Fixture',
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        isSimulated: true,
      },
    });
    await prisma.appointment.createMany({
      data: Array.from({ length: 1000 }, (_, minute) => slot(minute)),
    });
  });

  afterAll(async () => {
    await prisma.appointment.deleteMany({ where: { professionalId } });
    await prisma.patient.delete({ where: { id: patientId } });
    await prisma.$disconnect();
  });

  it('answers a window of exactly 1000 appointments in full, earliest first', async () => {
    const result = await service.list(window(0, 1200));

    expect(result).toHaveLength(1000);
    expect(result[0].startTime).toEqual(at(0));
    expect(result[999].startTime).toEqual(at(999));
  });

  it('refuses a window of 1001 appointments, and shortening it works', async () => {
    await prisma.appointment.create({ data: slot(1000) });

    const failure = service.list(window(0, 1200));
    await expect(failure).rejects.toBeInstanceOf(BadRequestException);
    await expect(failure).rejects.toMatchObject({
      response: {
        code: 'INVALID_APPOINTMENT_RANGE',
        message: 'The range holds more than 1000 appointments; shorten it',
      },
    });
    expect(await service.list(window(0, 500))).toHaveLength(500);
    // The last 501 appointments (minutes 500 to 1000) fit again.
    expect(await service.list(window(500, 1200))).toHaveLength(501);
  });
});
