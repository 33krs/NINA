import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentsService } from './appointments.service';
import { ListAppointmentsQueryDto } from './list-appointments-query.dto';
import { ReserveAppointmentDto } from './reserve-appointment.dto';
import { AddWaitlistEntryDto, ListWaitlistQueryDto } from './waitlist.dto';
import { WaitlistService } from './waitlist.service';

describe('professionalId in the request DTOs', () => {
  it.each([
    ReserveAppointmentDto,
    ListAppointmentsQueryDto,
    ListWaitlistQueryDto,
    AddWaitlistEntryDto,
  ])('%p refuses a value that is not a UUID', (dto) => {
    const invalid = (professionalId: string) =>
      validateSync(plainToInstance(dto, { professionalId })).some(
        (error) => error.property === 'professionalId',
      );

    expect(invalid('synthetic-professional')).toBe(true);
    expect(invalid(randomUUID())).toBe(false);
  });
});

const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' ? describe : describe.skip;

suite('the professional is an account', () => {
  const run = randomUUID().slice(0, 8);
  let prisma: PrismaService;
  let reservations: AppointmentsService;
  let waitlist: WaitlistService;
  let users = 0;

  const account = async (
    role: 'ADMIN' | 'INSTRUCTOR' | 'STUDENT' = 'STUDENT',
    isActive = true,
  ) => {
    users += 1;
    return (
      await prisma.user.create({
        data: {
          username: `pa${run}${users}`,
          passwordHash: 'not-a-real-hash',
          role,
          isActive,
        },
      })
    ).id;
  };
  const patient = async () =>
    (
      await prisma.patient.create({
        data: {
          rut: `pa-${run}-${randomUUID().slice(0, 8)}`,
          firstName: 'Synthetic',
          lastName: 'Professional',
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
        },
      })
    ).id;
  const reserve = (patientId: string, professionalId: string) =>
    reservations.reserve({
      patientId,
      professionalId,
      startTime: '2027-03-01T12:00:00.000Z',
      endTime: '2027-03-01T12:30:00.000Z',
      status: 'PENDING',
    });
  const refusal = { response: { code: 'PROFESSIONAL_NOT_FOUND' }, status: 404 };
  const stored = async (patientId: string) =>
    (await prisma.appointment.count({ where: { patientId } })) +
    (await prisma.waitlistEntry.count({ where: { patientId } }));

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    reservations = new AppointmentsService(prisma, {
      acquire: async () => true,
      release: async () => undefined,
    } as never);
    waitlist = new WaitlistService(prisma);
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it.each(['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const)(
    'accepts an active %s account',
    async (role) => {
      const professionalId = await account(role);
      const patientId = await patient();

      await reserve(patientId, professionalId);
      await waitlist.add({ patientId, professionalId }, professionalId);

      expect(await stored(patientId)).toBe(2);
    },
  );

  it('refuses a missing or inactive account and stores nothing', async () => {
    const actorId = await account();
    const patientId = await patient();

    for (const professionalId of [
      randomUUID(),
      await account('STUDENT', false),
    ]) {
      await expect(reserve(patientId, professionalId)).rejects.toMatchObject(
        refusal,
      );
      await expect(
        waitlist.add({ patientId, professionalId }, actorId),
      ).rejects.toMatchObject(refusal);
    }
    expect(await stored(patientId)).toBe(0);
  });

  it('keeps every professionalId pointing to an account in the database', async () => {
    const patientId = await patient();
    const professionalId = randomUUID();
    const createdById = await account();

    for (const write of [
      prisma.appointment.create({
        data: {
          patientId,
          professionalId,
          startTime: new Date('2027-03-02T12:00:00.000Z'),
          endTime: new Date('2027-03-02T12:30:00.000Z'),
          status: 'PENDING',
        },
      }),
      prisma.encounter.create({
        data: {
          patientId,
          professionalId,
          date: new Date(),
          status: 'IN_PROGRESS',
        },
      }),
      prisma.waitlistEntry.create({
        data: { patientId, professionalId, createdById },
      }),
    ])
      await expect(write).rejects.toMatchObject({ code: 'P2003' });
  });
});
