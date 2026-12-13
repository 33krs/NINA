import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { EncounterStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { EncountersService } from './encounters.service';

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
  const professional = (name: string) => `ec-${run}-${name}`;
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
          professionalId: professional(name),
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
    await appointment('real', realId, 'CONFIRMED');
    await appointment('real-cancelled', realId, 'CANCELLED');
  });

  afterAll(async () => {
    await prisma.encounter.deleteMany({
      where: { patient: { rut: { startsWith: `ec-${run}-` } } },
    });
    await prisma.appointment.deleteMany({
      where: { professionalId: { startsWith: `ec-${run}-` } },
    });
    await prisma.patient.deleteMany({
      where: { rut: { startsWith: `ec-${run}-` } },
    });
    await prisma.$disconnect();
  });

  it.each(['open', 'pending'])(
    'creates an encounter on the %s appointment',
    async (name) => {
      const created = await service.create(input(ids[name]));

      expect(created).toMatchObject({
        appointmentId: ids[name],
        patientId: simulatedId,
        status: 'IN_PROGRESS',
        soapSubjective: 'Headache',
      });
      expect(await encountersOf(ids[name])).toBe(1);
    },
  );

  it('answers 409 and writes nothing when the appointment already has an encounter', async () => {
    const failure = service.create(input(ids.open));

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject({
      response: { code: 'ENCOUNTER_ALREADY_RECORDED' },
    });
    expect(await encountersOf(ids.open)).toBe(1);
  });

  it('answers 409 and writes nothing on a cancelled appointment', async () => {
    const failure = service.create(input(ids.cancelled));

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject({
      response: { code: 'APPOINTMENT_CANCELLED' },
    });
    expect(await encountersOf(ids.cancelled)).toBe(0);
  });

  it('keeps the appointments of a real patient as not found, cancelled or not', async () => {
    for (const name of ['real', 'real-cancelled']) {
      const failure = service.create(input(ids[name]));

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'APPOINTMENT_NOT_FOUND' },
      });
      expect(await encountersOf(ids[name])).toBe(0);
    }
  });
});
