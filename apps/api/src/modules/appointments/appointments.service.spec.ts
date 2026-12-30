import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { AppointmentStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PrismaService } from '../../prisma/prisma.service';
import {
  APPOINTMENTS_PAGE_SIZE,
  AppointmentsService,
} from './appointments.service';
import { paginated } from '../../common/paginated';

describe('AppointmentsService', () => {
  const appointment = {
    id: 'appointment-1',
    patientId: 'patient-1',
    professionalId: '00000000-0000-4000-8000-000000000001',
    startTime: new Date('2030-01-01T10:00:00.000Z'),
    endTime: new Date('2030-01-01T10:30:00.000Z'),
    status: AppointmentStatus.CONFIRMED as AppointmentStatus,
  };
  const prisma = {
    appointment: {
      findUnique: jest.fn<() => Promise<typeof appointment | null>>(),
      findMany:
        jest.fn<
          () => Promise<
            (typeof appointment & { _count?: { encounters: number } })[]
          >
        >(),
      count: jest.fn<() => Promise<number>>(),
      update: jest.fn<() => Promise<typeof appointment>>(),
    },
    patient: {
      findUnique: jest.fn<() => Promise<{ id: string } | null>>(),
      findMany: jest.fn<() => Promise<{ id: string }[]>>(),
    },
    encounter: { findFirst: jest.fn<() => Promise<{ id: string } | null>>() },
    $queryRaw: jest.fn<() => Promise<unknown[]>>(),
    $transaction:
      jest.fn<
        (
          work: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>),
          options?: unknown,
        ) => Promise<unknown>
      >(),
  };
  let service: AppointmentsService;

  beforeEach(() => {
    jest.resetAllMocks();
    // The array form only awaits its operations, like the real client.
    prisma.$transaction.mockImplementation(async (work) =>
      typeof work === 'function' ? work(prisma) : Promise.all(work),
    );
    prisma.$queryRaw.mockResolvedValue([]);
    service = new AppointmentsService(
      prisma as unknown as PrismaService,
      {} as never,
    );
  });

  describe('listForPatient', () => {
    it('lists the first page of a simulated patient, newest first', async () => {
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.appointment.findMany.mockResolvedValue([
        { ...appointment, _count: { encounters: 0 } },
      ]);
      prisma.appointment.count.mockResolvedValue(45);

      await expect(service.listForPatient('patient-1')).resolves.toEqual(
        paginated([{ ...appointment, hasEncounter: false }], {
          total: 45,
          page: 1,
          pageSize: APPOINTMENTS_PAGE_SIZE,
        }),
      );
      expect(prisma.patient.findUnique).toHaveBeenCalledWith({
        where: { id: 'patient-1', isSimulated: true },
        select: { id: true },
      });
      expect(prisma.appointment.findMany).toHaveBeenCalledWith({
        where: { patientId: 'patient-1' },
        orderBy: [{ startTime: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: APPOINTMENTS_PAGE_SIZE,
        include: { _count: { select: { encounters: true } } },
      });
      expect(prisma.appointment.count).toHaveBeenCalledWith({
        where: { patientId: 'patient-1' },
      });
    });

    it.each([
      [0, false],
      [1, true],
      [2, true],
    ])(
      'says whether an appointment has an encounter (%i of them: %p)',
      async (encounters, hasEncounter) => {
        prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
        prisma.appointment.findMany.mockResolvedValue([
          { ...appointment, _count: { encounters } },
        ]);
        prisma.appointment.count.mockResolvedValue(1);

        const { items } = await service.listForPatient('patient-1');

        expect(items).toEqual([{ ...appointment, hasEncounter }]);
        expect(items[0]).not.toHaveProperty('_count');
      },
    );

    it('skips the earlier pages', async () => {
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.appointment.findMany.mockResolvedValue([]);
      prisma.appointment.count.mockResolvedValue(45);

      const result = await service.listForPatient('patient-1', 3);

      expect(result.meta).toEqual({
        total: 45,
        page: 3,
        pageSize: APPOINTMENTS_PAGE_SIZE,
      });
      expect(prisma.appointment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 2 * APPOINTMENTS_PAGE_SIZE,
          take: APPOINTMENTS_PAGE_SIZE,
        }),
      );
    });

    it('reads the page and its total in one repeatable-read transaction', async () => {
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.appointment.findMany.mockResolvedValue([]);
      prisma.appointment.count.mockResolvedValue(0);

      await service.listForPatient('patient-1', 2);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$transaction).toHaveBeenCalledWith(
        [expect.anything(), expect.anything()],
        { isolationLevel: 'RepeatableRead' },
      );
    });

    it('answers an empty page for a simulated patient without appointments', async () => {
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.appointment.findMany.mockResolvedValue([]);
      prisma.appointment.count.mockResolvedValue(0);

      await expect(service.listForPatient('patient-1')).resolves.toEqual(
        paginated([], { total: 0, page: 1, pageSize: APPOINTMENTS_PAGE_SIZE }),
      );
    });

    it('treats a real or missing patient as not found without reading appointments', async () => {
      prisma.patient.findUnique.mockResolvedValue(null);

      const failure = service.listForPatient('real-patient');

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'PATIENT_NOT_FOUND' },
      });
      expect(prisma.appointment.findMany).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it.each([AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED])(
      'cancels a %s appointment of a simulated patient',
      async (status) => {
        const cancelled = {
          ...appointment,
          status: AppointmentStatus.CANCELLED,
        };
        prisma.appointment.findUnique.mockResolvedValue({
          ...appointment,
          status,
        });
        prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
        prisma.appointment.update.mockResolvedValue(cancelled);

        await expect(service.cancel('appointment-1')).resolves.toEqual(
          cancelled,
        );
        expect(prisma.patient.findUnique).toHaveBeenCalledWith({
          where: { id: 'patient-1', isSimulated: true },
          select: { id: true },
        });
        expect(prisma.appointment.update).toHaveBeenCalledWith({
          where: { id: 'appointment-1' },
          data: { status: AppointmentStatus.CANCELLED },
        });
      },
    );

    it('answers an already cancelled appointment as it is, without writing', async () => {
      const cancelled = { ...appointment, status: AppointmentStatus.CANCELLED };
      prisma.appointment.findUnique.mockResolvedValue(cancelled);
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });

      await expect(service.cancel('appointment-1')).resolves.toEqual(cancelled);
      expect(prisma.appointment.update).not.toHaveBeenCalled();
    });

    it('refuses to cancel an appointment with an encounter, without writing', async () => {
      prisma.appointment.findUnique.mockResolvedValue(appointment);
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.encounter.findFirst.mockResolvedValue({ id: 'encounter-1' });

      const failure = service.cancel('appointment-1');

      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'ENCOUNTER_ALREADY_RECORDED' },
      });
      expect(prisma.appointment.update).not.toHaveBeenCalled();
    });

    it('answers 404 for a missing appointment', async () => {
      prisma.appointment.findUnique.mockResolvedValue(null);

      const failure = service.cancel('missing');

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'APPOINTMENT_NOT_FOUND' },
      });
      expect(prisma.patient.findUnique).not.toHaveBeenCalled();
      expect(prisma.appointment.update).not.toHaveBeenCalled();
    });

    it('answers the same 404 when the patient is real', async () => {
      prisma.appointment.findUnique.mockResolvedValue(appointment);
      prisma.patient.findUnique.mockResolvedValue(null);

      const failure = service.cancel('appointment-1');

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'APPOINTMENT_NOT_FOUND' },
      });
      expect(prisma.appointment.update).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const from = '2030-01-01T00:00:00.000Z';
    const to = '2030-01-08T00:00:00.000Z';
    const query = {
      professionalId: '00000000-0000-4000-8000-000000000001',
      from,
      to,
    };

    it('lists the appointments that overlap the window, earliest first', async () => {
      prisma.appointment.findMany.mockResolvedValue([appointment]);
      const patient = { id: 'patient-1', firstName: 'Ada', lastName: 'Soto' };
      prisma.patient.findMany.mockResolvedValue([patient]);

      await expect(service.list(query)).resolves.toEqual([
        { ...appointment, patient },
      ]);
      expect(prisma.appointment.findMany).toHaveBeenCalledWith({
        where: {
          professionalId: '00000000-0000-4000-8000-000000000001',
          startTime: { lt: new Date(to) },
          endTime: { gt: new Date(from) },
        },
        orderBy: [{ startTime: 'asc' }, { id: 'asc' }],
        include: {
          professional: { select: { id: true, name: true, profession: true } },
        },
        // One more than the cap tells a full calendar from an overfull one.
        take: 1001,
      });
    });

    it('answers exactly 1000 appointments and refuses 1001', async () => {
      const rows = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
          ...appointment,
          id: `appointment-${index}`,
        }));
      prisma.patient.findMany.mockResolvedValue([{ id: 'patient-1' }]);

      prisma.appointment.findMany.mockResolvedValue(rows(1000));
      await expect(service.list(query)).resolves.toHaveLength(1000);

      prisma.patient.findMany.mockClear();
      prisma.appointment.findMany.mockResolvedValue(rows(1001));
      const failure = service.list(query);
      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(failure).rejects.toMatchObject({
        response: {
          code: 'INVALID_APPOINTMENT_RANGE',
          message: 'The range holds more than 1000 appointments; shorten it',
        },
      });
      // Nothing is cut silently and no patient lookup is spent on it.
      expect(prisma.patient.findMany).not.toHaveBeenCalled();
    });

    it('drops the appointments of real patients', async () => {
      const real = { ...appointment, id: 'appointment-2', patientId: 'real' };
      prisma.appointment.findMany.mockResolvedValue([appointment, real]);
      const patient = { id: 'patient-1', firstName: 'Ada', lastName: 'Soto' };
      prisma.patient.findMany.mockResolvedValue([patient]);

      await expect(service.list(query)).resolves.toEqual([
        { ...appointment, patient },
      ]);
      expect(prisma.patient.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['patient-1', 'real'] }, isSimulated: true },
        select: { id: true, firstName: true, lastName: true },
      });
    });

    it('answers an empty list without looking up patients', async () => {
      prisma.appointment.findMany.mockResolvedValue([]);

      await expect(service.list(query)).resolves.toEqual([]);
      expect(prisma.patient.findMany).not.toHaveBeenCalled();
    });

    it.each([
      ['equal to from', from],
      ['before from', '2029-12-31T00:00:00.000Z'],
    ])('answers 400 when to is %s', async (_, end) => {
      const failure = service.list({ ...query, to: end });

      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'INVALID_APPOINTMENT_RANGE' },
      });
      expect(prisma.appointment.findMany).not.toHaveBeenCalled();
    });

    it('allows exactly 31 days and refuses one millisecond more', async () => {
      prisma.appointment.findMany.mockResolvedValue([]);
      const start = new Date(from).getTime();

      await expect(
        service.list({
          ...query,
          to: new Date(start + 31 * DAY).toISOString(),
        }),
      ).resolves.toEqual([]);

      const failure = service.list({
        ...query,
        to: new Date(start + 31 * DAY + 1).toISOString(),
      });
      await expect(failure).rejects.toMatchObject({
        response: { code: 'INVALID_APPOINTMENT_RANGE' },
      });
      expect(prisma.appointment.findMany).toHaveBeenCalledTimes(1);
    });
  });
});
