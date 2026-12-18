import { ConflictException, NotFoundException } from '@nestjs/common';
import { AppointmentStatus, EncounterStatus, Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateEncounterDto } from './create-encounter.dto';
import { paginated } from '../../common/paginated';
import { ENCOUNTERS_PAGE_SIZE, EncountersService } from './encounters.service';

describe('EncountersService', () => {
  const appointment = {
    id: 'appointment-1',
    patientId: 'patient-1',
    professionalId: 'professional-1',
    startTime: new Date('2026-10-10T10:00:00.000Z'),
    status: AppointmentStatus.CONFIRMED as AppointmentStatus,
  };
  const encounter = {
    id: 'encounter-1',
    appointmentId: appointment.id,
    patientId: appointment.patientId,
    professionalId: appointment.professionalId,
    date: appointment.startTime,
    status: EncounterStatus.IN_PROGRESS,
    soapSubjective: 'Headache',
    soapObjective: null,
    soapAssessment: null,
    soapPlan: null,
  };
  const prisma = {
    appointment: {
      findUnique: jest.fn<() => Promise<typeof appointment | null>>(),
    },
    patient: {
      findUnique: jest.fn<() => Promise<{ id: string } | null>>(),
    },
    encounter: {
      create: jest.fn<() => Promise<typeof encounter>>(),
      findMany: jest.fn<() => Promise<(typeof encounter)[]>>(),
      findFirst: jest.fn<() => Promise<{ id: string } | null>>(),
      count: jest.fn<() => Promise<number>>(),
      findUnique: jest.fn<() => Promise<{ status: EncounterStatus } | null>>(),
      update: jest.fn<() => Promise<Record<string, unknown>>>(),
    },
    // The lock query every write transaction runs first.
    $queryRaw: jest.fn<() => Promise<{ status: 'ACTIVE' | 'PASSIVE' }[]>>(),
    $transaction:
      jest.fn<(work: unknown, options?: unknown) => Promise<unknown>>(),
  };
  let service: EncountersService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$queryRaw.mockResolvedValue([{ status: 'ACTIVE' }]);
    // The callback form runs against this same double; the array form only
    // awaits its operations, like the real client.
    prisma.$transaction.mockImplementation(async (work) =>
      typeof work === 'function'
        ? (work as (tx: unknown) => Promise<unknown>)(prisma)
        : Promise.all(work as Promise<unknown>[]),
    );
    service = new EncountersService(prisma as unknown as PrismaService);
  });

  it('creates an encounter using its appointment details', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });
    prisma.encounter.create.mockResolvedValue(encounter);
    const input: CreateEncounterDto = {
      appointmentId: appointment.id,
      status: EncounterStatus.IN_PROGRESS,
      soapSubjective: 'Headache',
    };

    await expect(service.create(input)).resolves.toEqual(encounter);
    expect(prisma.appointment.findUnique).toHaveBeenCalledWith({
      where: { id: appointment.id },
      select: {
        id: true,
        patientId: true,
        professionalId: true,
        startTime: true,
        status: true,
      },
    });
    expect(prisma.encounter.findFirst).toHaveBeenCalledWith({
      where: { appointmentId: appointment.id },
      select: { id: true },
    });
    expect(prisma.encounter.create).toHaveBeenCalledWith({
      data: {
        appointmentId: appointment.id,
        patientId: appointment.patientId,
        professionalId: appointment.professionalId,
        date: appointment.startTime,
        status: EncounterStatus.IN_PROGRESS,
        soapSubjective: 'Headache',
      },
    });
  });

  it('answers 409 PATIENT_PASSIVE and creates nothing for a passive patient', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });
    prisma.encounter.findFirst.mockResolvedValue(null);
    prisma.$queryRaw.mockResolvedValue([{ status: 'PASSIVE' }]);

    const failure = service.create({
      appointmentId: appointment.id,
      status: EncounterStatus.IN_PROGRESS,
    });

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject({
      response: { code: 'PATIENT_PASSIVE' },
    });
    expect(prisma.encounter.create).not.toHaveBeenCalled();
    const [query] = prisma.$queryRaw.mock.calls[0] as unknown as [
      TemplateStringsArray,
    ];
    expect(query.join('?')).toMatch(/FOR SHARE/);
  });

  it('requires the appointment patient to be simulated', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });

    await service.create({
      appointmentId: appointment.id,
      status: EncounterStatus.IN_PROGRESS,
    });

    expect(prisma.patient.findUnique).toHaveBeenCalledWith({
      where: { id: appointment.patientId, isSimulated: true },
      select: { id: true },
    });
  });

  it('treats an appointment of a real patient as not found', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue(null);

    const failure = service.create({
      appointmentId: appointment.id,
      status: EncounterStatus.IN_PROGRESS,
    });

    await expect(failure).rejects.toBeInstanceOf(NotFoundException);
    await expect(failure).rejects.toThrow('Appointment not found');
    await expect(failure).rejects.toMatchObject({
      response: { code: 'APPOINTMENT_NOT_FOUND' },
    });
    expect(prisma.encounter.create).not.toHaveBeenCalled();
  });

  it.each([AppointmentStatus.PENDING, AppointmentStatus.CONFIRMED])(
    'creates an encounter on a %s appointment without one',
    async (status) => {
      prisma.appointment.findUnique.mockResolvedValue({
        ...appointment,
        status,
      });
      prisma.patient.findUnique.mockResolvedValue({
        id: appointment.patientId,
      });
      prisma.encounter.findFirst.mockResolvedValue(null);
      prisma.encounter.create.mockResolvedValue(encounter);

      await expect(
        service.create({
          appointmentId: appointment.id,
          status: EncounterStatus.IN_PROGRESS,
        }),
      ).resolves.toEqual(encounter);
    },
  );

  it('answers 409 when the appointment is cancelled', async () => {
    prisma.appointment.findUnique.mockResolvedValue({
      ...appointment,
      status: AppointmentStatus.CANCELLED,
    });
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });
    prisma.encounter.findFirst.mockResolvedValue(null);

    const failure = service.create({
      appointmentId: appointment.id,
      status: EncounterStatus.IN_PROGRESS,
    });

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject({
      response: {
        code: 'APPOINTMENT_CANCELLED',
        message: 'A cancelled appointment cannot have an encounter',
      },
    });
    expect(prisma.encounter.create).not.toHaveBeenCalled();
  });

  it('answers 409 when the appointment already has an encounter', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });
    prisma.encounter.findFirst.mockResolvedValue({ id: encounter.id });

    const failure = service.create({
      appointmentId: appointment.id,
      status: EncounterStatus.IN_PROGRESS,
    });

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject({
      response: {
        code: 'ENCOUNTER_ALREADY_RECORDED',
        message: 'That appointment already has an encounter',
      },
    });
    expect(prisma.encounter.create).not.toHaveBeenCalled();
  });

  // Two simultaneous requests can both pass the read above. The partial unique
  // index on Encounter.appointmentId then rejects the second write, and that
  // rejection must read as the same 409 the check gives.
  const violation = (
    meta: Record<string, unknown>,
    code = 'P2002',
  ): Prisma.PrismaClientKnownRequestError =>
    new Prisma.PrismaClientKnownRequestError('private DB detail', {
      code,
      clientVersion: 'test',
      meta,
    });
  const createWhileOpen = () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });
    prisma.encounter.findFirst.mockResolvedValue(null);
    return service.create({
      appointmentId: appointment.id,
      status: EncounterStatus.IN_PROGRESS,
    });
  };

  it('answers 409 when the index rejects an encounter written meanwhile', async () => {
    prisma.encounter.create.mockRejectedValue(
      violation({ modelName: 'Encounter', target: ['appointmentId'] }),
    );

    const failure = createWhileOpen();

    await expect(failure).rejects.toBeInstanceOf(ConflictException);
    await expect(failure).rejects.toMatchObject({
      response: {
        code: 'ENCOUNTER_ALREADY_RECORDED',
        message: 'That appointment already has an encounter',
      },
    });
  });

  it.each([
    ['another field', violation({ modelName: 'Encounter', target: ['id'] })],
    [
      'another model',
      violation({ modelName: 'Patient', target: ['appointmentId'] }),
    ],
    ['an unknown target', violation({ modelName: 'Encounter' })],
    ['another error code', violation({ modelName: 'Encounter' }, 'P2003')],
  ])(
    'does not read a failure on %s as a recorded encounter',
    async (_, error) => {
      prisma.encounter.create.mockRejectedValue(error);

      await expect(createWhileOpen()).rejects.toBe(error);
    },
  );

  it('answers a cancelled appointment with an encounter as cancelled', async () => {
    prisma.appointment.findUnique.mockResolvedValue({
      ...appointment,
      status: AppointmentStatus.CANCELLED,
    });
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });
    prisma.encounter.findFirst.mockResolvedValue({ id: encounter.id });

    await expect(
      service.create({
        appointmentId: appointment.id,
        status: EncounterStatus.IN_PROGRESS,
      }),
    ).rejects.toMatchObject({ response: { code: 'APPOINTMENT_CANCELLED' } });
  });

  it('keeps a real patient as not found even when its appointment is cancelled or recorded', async () => {
    prisma.appointment.findUnique.mockResolvedValue({
      ...appointment,
      status: AppointmentStatus.CANCELLED,
    });
    prisma.patient.findUnique.mockResolvedValue(null);
    prisma.encounter.findFirst.mockResolvedValue({ id: encounter.id });

    await expect(
      service.create({
        appointmentId: appointment.id,
        status: EncounterStatus.IN_PROGRESS,
      }),
    ).rejects.toMatchObject({ response: { code: 'APPOINTMENT_NOT_FOUND' } });
    expect(prisma.encounter.findFirst).not.toHaveBeenCalled();
  });

  it('does not hide an unexpected failure of the encounter lookup', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });
    prisma.encounter.findFirst.mockRejectedValue(new Error('connection lost'));

    await expect(
      service.create({
        appointmentId: appointment.id,
        status: EncounterStatus.IN_PROGRESS,
      }),
    ).rejects.toThrow('connection lost');
    expect(prisma.encounter.create).not.toHaveBeenCalled();
  });

  it('rejects an appointment that does not exist', async () => {
    prisma.appointment.findUnique.mockResolvedValue(null);
    const input: CreateEncounterDto = {
      appointmentId: 'missing-appointment',
      status: EncounterStatus.IN_PROGRESS,
    };

    await expect(service.create(input)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.create(input)).rejects.toMatchObject({
      response: { code: 'APPOINTMENT_NOT_FOUND' },
    });
    expect(prisma.encounter.create).not.toHaveBeenCalled();
  });

  describe('listForPatient', () => {
    it('lists the first page of a simulated patient, newest first', async () => {
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.encounter.findMany.mockResolvedValue([encounter]);
      prisma.encounter.count.mockResolvedValue(45);

      await expect(service.listForPatient('patient-1')).resolves.toEqual(
        paginated([encounter], {
          total: 45,
          page: 1,
          pageSize: ENCOUNTERS_PAGE_SIZE,
        }),
      );
      expect(prisma.patient.findUnique).toHaveBeenCalledWith({
        where: { id: 'patient-1', isSimulated: true },
        select: { id: true },
      });
      expect(prisma.encounter.findMany).toHaveBeenCalledWith({
        where: { patientId: 'patient-1' },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: ENCOUNTERS_PAGE_SIZE,
      });
      expect(prisma.encounter.count).toHaveBeenCalledWith({
        where: { patientId: 'patient-1' },
      });
    });

    it('skips the earlier pages', async () => {
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.encounter.findMany.mockResolvedValue([]);
      prisma.encounter.count.mockResolvedValue(45);

      const result = await service.listForPatient('patient-1', 3);

      expect(result.meta).toEqual({
        total: 45,
        page: 3,
        pageSize: ENCOUNTERS_PAGE_SIZE,
      });
      expect(prisma.encounter.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 2 * ENCOUNTERS_PAGE_SIZE,
          take: ENCOUNTERS_PAGE_SIZE,
        }),
      );
    });

    it('reads the page and its total in one repeatable-read transaction', async () => {
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.encounter.findMany.mockResolvedValue([]);
      prisma.encounter.count.mockResolvedValue(0);

      await service.listForPatient('patient-1', 2);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$transaction).toHaveBeenCalledWith(
        [expect.anything(), expect.anything()],
        { isolationLevel: 'RepeatableRead' },
      );
    });

    it('answers an empty page for a simulated patient without encounters', async () => {
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.encounter.findMany.mockResolvedValue([]);
      prisma.encounter.count.mockResolvedValue(0);

      await expect(service.listForPatient('patient-1')).resolves.toEqual(
        paginated([], { total: 0, page: 1, pageSize: ENCOUNTERS_PAGE_SIZE }),
      );
    });

    it('treats a real or missing patient as not found without reading encounters', async () => {
      prisma.patient.findUnique.mockResolvedValue(null);

      const failure = service.listForPatient('real-patient');

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'PATIENT_NOT_FOUND' },
      });
      expect(prisma.encounter.findMany).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    const noRow = () =>
      new Prisma.PrismaClientKnownRequestError('No record was found', {
        code: 'P2025',
        clientVersion: 'test',
      });
    const open = {
      id: 'encounter-1',
      patient: { isSimulated: true },
      status: { not: EncounterStatus.COMPLETED },
    };
    // The patient lookup that precedes the lock, then the fallback read.
    const ownedBy = () =>
      prisma.encounter.findUnique.mockResolvedValueOnce({
        patientId: appointment.patientId,
      } as never);

    it('edits the SOAP note and moves the status in one guarded write', async () => {
      const saved = { ...encounter, status: EncounterStatus.COMPLETED };
      ownedBy();
      prisma.encounter.update.mockResolvedValue(saved);

      await expect(
        service.update('encounter-1', {
          status: EncounterStatus.COMPLETED,
          soapPlan: 'Rest',
        }),
      ).resolves.toEqual(saved);
      expect(prisma.encounter.update).toHaveBeenCalledWith({
        where: open,
        data: { status: EncounterStatus.COMPLETED, soapPlan: 'Rest' },
      });
      // Only the patient lookup: the fallback read is for a rejected write.
      expect(prisma.encounter.findUnique).toHaveBeenCalledTimes(1);
    });

    it('share-locks the patient inside the transaction before it writes', async () => {
      ownedBy();
      prisma.encounter.update.mockResolvedValue(encounter);

      await service.update('encounter-1', { soapPlan: 'Rest' });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.encounter.update.mock.invocationCallOrder[0],
      );
      const [query] = prisma.$queryRaw.mock.calls[0] as unknown as [
        TemplateStringsArray,
      ];
      expect(query.join('?')).toMatch(/FOR SHARE/);
    });

    it('answers 409 PATIENT_PASSIVE and writes nothing for a passive patient', async () => {
      ownedBy();
      prisma.$queryRaw.mockResolvedValue([{ status: 'PASSIVE' }]);

      const failure = service.update('encounter-1', { soapPlan: 'Rest' });

      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'PATIENT_PASSIVE' },
      });
      expect(prisma.encounter.update).not.toHaveBeenCalled();
    });

    it('answers 409 when the encounter is already completed', async () => {
      ownedBy();
      prisma.encounter.update.mockRejectedValue(noRow());
      prisma.encounter.findUnique.mockResolvedValueOnce({
        status: EncounterStatus.COMPLETED,
      } as never);

      const failure = service.update('encounter-1', { soapPlan: 'Rest' });

      await expect(failure).rejects.toBeInstanceOf(ConflictException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'ENCOUNTER_COMPLETED' },
      });
    });

    it('answers 404 for a missing encounter or one of a real patient', async () => {
      prisma.encounter.findUnique.mockResolvedValue(null);

      const failure = service.update('encounter-1', { soapPlan: 'Rest' });

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'ENCOUNTER_NOT_FOUND' },
      });
      expect(prisma.encounter.findUnique).toHaveBeenCalledWith({
        where: { id: 'encounter-1', patient: { isSimulated: true } },
        select: { patientId: true },
      });
      expect(prisma.encounter.update).not.toHaveBeenCalled();
    });

    it('answers 404, not a passive 409, when the patient is not simulated at the lock', async () => {
      // The patient was reclassified between the lookup and the lock.
      ownedBy();
      prisma.$queryRaw.mockResolvedValue([]);

      const failure = service.update('encounter-1', { soapPlan: 'Rest' });

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'ENCOUNTER_NOT_FOUND' },
      });
      expect(prisma.encounter.update).not.toHaveBeenCalled();
    });

    it('answers 404, not 409, when the encounter is open but no row matched', async () => {
      ownedBy();
      prisma.encounter.update.mockRejectedValue(noRow());
      prisma.encounter.findUnique.mockResolvedValueOnce({
        status: EncounterStatus.IN_PROGRESS,
      } as never);

      const failure = service.update('encounter-1', { soapPlan: 'Rest' });

      await expect(failure).rejects.toBeInstanceOf(NotFoundException);
      await expect(failure).rejects.toMatchObject({
        response: { code: 'ENCOUNTER_NOT_FOUND' },
      });
    });

    it('does not hide an unexpected database failure', async () => {
      const failure = new Error('connection lost');
      ownedBy();
      prisma.encounter.update.mockRejectedValue(failure);

      await expect(service.update('encounter-1', {})).rejects.toBe(failure);
      expect(prisma.encounter.findUnique).toHaveBeenCalledTimes(1);
    });
  });
});
