import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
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
    diagnoses: [] as Array<{ code: string; isPrincipal: boolean }>,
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
    encounterDiagnosis: {
      deleteMany: jest.fn<(args: unknown) => Promise<unknown>>(),
      createMany: jest.fn<(args: unknown) => Promise<unknown>>(),
      findMany: jest.fn<(args: unknown) => Promise<unknown[]>>(),
    },
    // The lock query every write transaction runs first.
    $queryRaw:
      jest.fn<
        () => Promise<{ status: 'ACTIVE' | 'PASSIVE'; isActive?: boolean }[]>
      >(),
    $transaction:
      jest.fn<(work: unknown, options?: unknown) => Promise<unknown>>(),
  };
  let service: EncountersService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$queryRaw.mockResolvedValue([{ status: 'ACTIVE', isActive: true }]);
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

    await expect(service.create(input, 'account-1')).resolves.toEqual(
      encounter,
    );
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
        recordedById: 'account-1',
        date: appointment.startTime,
        status: EncounterStatus.IN_PROGRESS,
        soapSubjective: 'Headache',
      },
      include: { diagnoses: true },
    });
  });

  it('answers 409 PATIENT_PASSIVE and creates nothing for a passive patient', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });
    prisma.encounter.findFirst.mockResolvedValue(null);
    prisma.$queryRaw.mockResolvedValue([{ status: 'PASSIVE' }]);

    const failure = service.create(
      {
        appointmentId: appointment.id,
        status: EncounterStatus.IN_PROGRESS,
      },
      'account-1',
    );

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
    prisma.encounter.create.mockResolvedValue(encounter);

    await service.create(
      {
        appointmentId: appointment.id,
        status: EncounterStatus.IN_PROGRESS,
      },
      'account-1',
    );

    expect(prisma.patient.findUnique).toHaveBeenCalledWith({
      where: { id: appointment.patientId, isSimulated: true },
      select: { id: true },
    });
  });

  it('treats an appointment of a real patient as not found', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue(null);

    const failure = service.create(
      {
        appointmentId: appointment.id,
        status: EncounterStatus.IN_PROGRESS,
      },
      'account-1',
    );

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
        service.create(
          {
            appointmentId: appointment.id,
            status: EncounterStatus.IN_PROGRESS,
          },
          'account-1',
        ),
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

    const failure = service.create(
      {
        appointmentId: appointment.id,
        status: EncounterStatus.IN_PROGRESS,
      },
      'account-1',
    );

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

    const failure = service.create(
      {
        appointmentId: appointment.id,
        status: EncounterStatus.IN_PROGRESS,
      },
      'account-1',
    );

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
    return service.create(
      {
        appointmentId: appointment.id,
        status: EncounterStatus.IN_PROGRESS,
      },
      'account-1',
    );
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
      service.create(
        {
          appointmentId: appointment.id,
          status: EncounterStatus.IN_PROGRESS,
        },
        'account-1',
      ),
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
      service.create(
        {
          appointmentId: appointment.id,
          status: EncounterStatus.IN_PROGRESS,
        },
        'account-1',
      ),
    ).rejects.toMatchObject({ response: { code: 'APPOINTMENT_NOT_FOUND' } });
    expect(prisma.encounter.findFirst).not.toHaveBeenCalled();
  });

  it('does not hide an unexpected failure of the encounter lookup', async () => {
    prisma.appointment.findUnique.mockResolvedValue(appointment);
    prisma.patient.findUnique.mockResolvedValue({ id: appointment.patientId });
    prisma.encounter.findFirst.mockRejectedValue(new Error('connection lost'));

    await expect(
      service.create(
        {
          appointmentId: appointment.id,
          status: EncounterStatus.IN_PROGRESS,
        },
        'account-1',
      ),
    ).rejects.toThrow('connection lost');
    expect(prisma.encounter.create).not.toHaveBeenCalled();
  });

  it('rejects an appointment that does not exist', async () => {
    prisma.appointment.findUnique.mockResolvedValue(null);
    const input: CreateEncounterDto = {
      appointmentId: 'missing-appointment',
      status: EncounterStatus.IN_PROGRESS,
    };

    await expect(service.create(input, 'account-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.create(input, 'account-1')).rejects.toMatchObject({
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
        include: { diagnoses: true },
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
      // Completing needs a diagnosis: this encounter already has one.
      const saved = {
        ...encounter,
        status: EncounterStatus.COMPLETED,
        diagnoses: [{ code: 'I10', isPrincipal: true }],
      };
      ownedBy();
      prisma.encounter.update.mockResolvedValue(saved);

      await expect(
        service.update('encounter-1', {
          status: EncounterStatus.COMPLETED,
          soapPlan: 'Rest',
        }),
      ).resolves.toEqual({
        ...saved,
        diagnoses: [
          {
            code: 'I10',
            name: 'Hipertensión esencial (primaria)',
            isPrincipal: true,
          },
        ],
      });
      expect(prisma.encounter.update).toHaveBeenCalledWith({
        where: open,
        data: { status: EncounterStatus.COMPLETED, soapPlan: 'Rest' },
        include: { diagnoses: true },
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
  describe('diagnoses', () => {
    const list = [
      { code: 'K30', isPrincipal: false },
      { code: 'E11.9', isPrincipal: true },
    ];
    const open = {
      id: 'encounter-1',
      patient: { isSimulated: true },
      status: { not: EncounterStatus.COMPLETED },
    };
    const ownedBy = () =>
      prisma.encounter.findUnique.mockResolvedValueOnce({
        patientId: appointment.patientId,
      } as never);

    it('creates the diagnoses with the encounter, in the same write', async () => {
      prisma.appointment.findUnique.mockResolvedValue(appointment);
      prisma.patient.findUnique.mockResolvedValue({
        id: appointment.patientId,
      });
      prisma.encounter.findFirst.mockResolvedValue(null);
      prisma.encounter.create.mockResolvedValue({
        ...encounter,
        diagnoses: list,
      });

      const created = await service.create(
        {
          appointmentId: appointment.id,
          status: EncounterStatus.IN_PROGRESS,
          diagnoses: list,
        },
        'account-1',
      );

      expect(prisma.encounter.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            diagnoses: { create: list },
          }),
          include: { diagnoses: true },
        }),
      );
      expect(created.diagnoses).toEqual([
        {
          code: 'E11.9',
          name: 'Diabetes mellitus tipo 2, sin complicaciones',
          isPrincipal: true,
        },
        { code: 'K30', name: 'Dispepsia', isPrincipal: false },
      ]);
    });

    it('sends no nested write when the encounter is created without diagnoses or with none', async () => {
      prisma.appointment.findUnique.mockResolvedValue(appointment);
      prisma.patient.findUnique.mockResolvedValue({
        id: appointment.patientId,
      });
      prisma.encounter.findFirst.mockResolvedValue(null);
      prisma.encounter.create.mockResolvedValue(encounter);

      await service.create(
        {
          appointmentId: appointment.id,
          status: EncounterStatus.IN_PROGRESS,
        },
        'account-1',
      );
      await service.create(
        {
          appointmentId: appointment.id,
          status: EncounterStatus.IN_PROGRESS,
          diagnoses: [],
        },
        'account-1',
      );

      for (const [call] of prisma.encounter.create.mock.calls as unknown as [
        { data: object },
      ][])
        expect(call.data).not.toHaveProperty('diagnoses');
    });

    it('refuses a bad list before reading or writing anything', async () => {
      const failure = service.create(
        {
          appointmentId: appointment.id,
          status: EncounterStatus.IN_PROGRESS,
          diagnoses: [{ code: 'X99.9', isPrincipal: true }],
        },
        'account-1',
      );

      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.update('encounter-1', {
          diagnoses: [{ code: 'I10', isPrincipal: false }],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.appointment.findUnique).not.toHaveBeenCalled();
      expect(prisma.encounter.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('replaces the list under the patient lock and the encounter lock, then answers it named', async () => {
      ownedBy();
      prisma.encounter.update.mockResolvedValue(encounter);
      prisma.encounterDiagnosis.findMany.mockResolvedValue(list);

      const saved = await service.update('encounter-1', { diagnoses: list });

      expect(prisma.encounter.update).toHaveBeenCalledWith({
        where: open,
        data: {},
        include: { diagnoses: true },
      });
      expect(prisma.encounterDiagnosis.deleteMany).toHaveBeenCalledWith({
        where: { encounterId: 'encounter-1' },
      });
      expect(prisma.encounterDiagnosis.createMany).toHaveBeenCalledWith({
        data: list.map((diagnosis) => ({
          encounterId: 'encounter-1',
          ...diagnosis,
        })),
      });
      const order = [
        prisma.$queryRaw.mock.invocationCallOrder[0],
        prisma.$queryRaw.mock.invocationCallOrder[1],
        prisma.encounter.update.mock.invocationCallOrder[0],
        prisma.encounterDiagnosis.deleteMany.mock.invocationCallOrder[0],
        prisma.encounterDiagnosis.createMany.mock.invocationCallOrder[0],
        prisma.encounterDiagnosis.findMany.mock.invocationCallOrder[0],
      ];
      expect(order).toEqual([...order].sort((a, b) => a - b));
      const [, rowLock] = prisma.$queryRaw.mock.calls as unknown as [
        unknown,
        [TemplateStringsArray],
      ];
      expect(rowLock[0].join('?')).toMatch(
        /FROM "Encounter" WHERE "id" = \? FOR NO KEY UPDATE/,
      );
      expect(saved.diagnoses.map((diagnosis) => diagnosis.code)).toEqual([
        'E11.9',
        'K30',
      ]);
    });

    it('keeps a written diagnosis that is now the name of a code, and refuses a new one', async () => {
      const written = [{ text: 'Fibromialgia', isPrincipal: true }];
      prisma.encounterDiagnosis.findMany.mockResolvedValueOnce([]);
      await expect(
        service.update('encounter-1', { diagnoses: written }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();

      ownedBy();
      prisma.encounter.update.mockResolvedValue(encounter);
      prisma.encounterDiagnosis.findMany.mockResolvedValueOnce(written);
      prisma.encounterDiagnosis.findMany.mockResolvedValueOnce(written);

      const saved = await service.update('encounter-1', { diagnoses: written });

      expect(saved.diagnoses).toMatchObject([{ name: 'Fibromialgia' }]);
    });

    it('clears the list with an empty one, writing no row', async () => {
      ownedBy();
      prisma.encounter.update.mockResolvedValue(encounter);
      prisma.encounterDiagnosis.findMany.mockResolvedValue([]);

      const saved = await service.update('encounter-1', { diagnoses: [] });

      expect(prisma.encounterDiagnosis.deleteMany).toHaveBeenCalledTimes(1);
      expect(prisma.encounterDiagnosis.createMany).not.toHaveBeenCalled();
      expect(saved.diagnoses).toEqual([]);
    });

    it('does not touch the diagnoses, nor lock the encounter row, when the edit does not send them', async () => {
      ownedBy();
      prisma.encounter.update.mockResolvedValue(encounter);

      await service.update('encounter-1', { soapPlan: 'Rest' });

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.encounterDiagnosis.deleteMany).not.toHaveBeenCalled();
      expect(prisma.encounterDiagnosis.createMany).not.toHaveBeenCalled();
      expect(prisma.encounterDiagnosis.findMany).not.toHaveBeenCalled();
    });

    it('keeps the diagnoses of a completed encounter: the guarded write finds no row and nothing else runs', async () => {
      ownedBy();
      prisma.encounter.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('No record', {
          code: 'P2025',
          clientVersion: 'test',
        }),
      );
      prisma.encounter.findUnique.mockResolvedValueOnce({
        status: EncounterStatus.COMPLETED,
      });

      await expect(
        service.update('encounter-1', { diagnoses: list }),
      ).rejects.toMatchObject({ response: { code: 'ENCOUNTER_COMPLETED' } });
      expect(prisma.encounterDiagnosis.deleteMany).not.toHaveBeenCalled();
      expect(prisma.encounterDiagnosis.createMany).not.toHaveBeenCalled();
    });

    it('answers 409 PATIENT_PASSIVE and writes no diagnosis for a passive patient', async () => {
      ownedBy();
      prisma.$queryRaw.mockResolvedValue([{ status: 'PASSIVE' }]);

      await expect(
        service.update('encounter-1', { diagnoses: list }),
      ).rejects.toMatchObject({ response: { code: 'PATIENT_PASSIVE' } });
      expect(prisma.encounter.update).not.toHaveBeenCalled();
      expect(prisma.encounterDiagnosis.deleteMany).not.toHaveBeenCalled();
    });

    it('lists each encounter of the history with its diagnoses named', async () => {
      prisma.patient.findUnique.mockResolvedValue({ id: 'patient-1' });
      prisma.encounter.findMany.mockResolvedValue([
        { ...encounter, diagnoses: list },
        encounter,
      ]);
      prisma.encounter.count.mockResolvedValue(2);

      const page = await service.listForPatient('patient-1');

      expect(page.items.map((item) => item.diagnoses.length)).toEqual([2, 0]);
      expect(page.items[0].diagnoses[0]).toEqual({
        code: 'E11.9',
        name: 'Diabetes mellitus tipo 2, sin complicaciones',
        isPrincipal: true,
      });
    });
  });

  describe('completing an encounter', () => {
    const list = [{ code: 'I10', isPrincipal: true }];
    const needed = {
      details: [
        {
          field: 'diagnoses',
          message:
            'diagnoses must have at least one entry to complete the encounter',
        },
      ],
    };
    const ownedBy = () =>
      prisma.encounter.findUnique.mockResolvedValueOnce({
        patientId: appointment.patientId,
      } as never);
    const scheduled = () => {
      prisma.appointment.findUnique.mockResolvedValue(appointment);
      prisma.patient.findUnique.mockResolvedValue({
        id: appointment.patientId,
      });
      prisma.encounter.findFirst.mockResolvedValue(null);
      prisma.encounter.create.mockResolvedValue(encounter);
    };

    it('refuses to create a completed encounter with no diagnosis before reading or writing anything', async () => {
      for (const diagnoses of [undefined, []]) {
        const failure = service.create(
          {
            appointmentId: appointment.id,
            status: EncounterStatus.COMPLETED,
            diagnoses,
          },
          'account-1',
        );

        await expect(failure).rejects.toBeInstanceOf(BadRequestException);
        await expect(failure).rejects.toMatchObject({
          response: needed,
        });
      }
      expect(prisma.appointment.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.encounter.create).not.toHaveBeenCalled();
    });

    it('creates a completed encounter with its diagnoses', async () => {
      scheduled();
      prisma.encounter.create.mockResolvedValue({
        ...encounter,
        status: EncounterStatus.COMPLETED,
        diagnoses: list,
      } as never);

      const created = await service.create(
        {
          appointmentId: appointment.id,
          status: EncounterStatus.COMPLETED,
          diagnoses: list,
        },
        'account-1',
      );

      expect(created.status).toBe(EncounterStatus.COMPLETED);
      expect(created.diagnoses.map(({ code }) => code)).toEqual(['I10']);
    });

    it('still creates an open or cancelled encounter with no diagnosis', async () => {
      scheduled();

      for (const status of [
        EncounterStatus.SCHEDULED,
        EncounterStatus.IN_PROGRESS,
        EncounterStatus.CANCELLED,
      ])
        await expect(
          service.create(
            { appointmentId: appointment.id, status },
            'account-1',
          ),
        ).resolves.toBeDefined();
      expect(prisma.encounter.create).toHaveBeenCalledTimes(3);
    });

    it('refuses to complete with an empty list before reading anything', async () => {
      const failure = service.update('encounter-1', {
        status: EncounterStatus.COMPLETED,
        diagnoses: [],
      });

      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(failure).rejects.toMatchObject({ response: needed });
      expect(prisma.encounter.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('completes with a list sent, and with the diagnoses the encounter already has', async () => {
      ownedBy();
      prisma.encounter.update.mockResolvedValue({
        ...encounter,
        status: EncounterStatus.COMPLETED,
        diagnoses: list,
      });
      prisma.encounterDiagnosis.findMany.mockResolvedValue(list);
      await expect(
        service.update('encounter-1', {
          status: EncounterStatus.COMPLETED,
          diagnoses: list,
        }),
      ).resolves.toMatchObject({ status: EncounterStatus.COMPLETED });

      ownedBy();
      await expect(
        service.update('encounter-1', { status: EncounterStatus.COMPLETED }),
      ).resolves.toMatchObject({
        status: EncounterStatus.COMPLETED,
        diagnoses: [{ code: 'I10', isPrincipal: true }],
      });
    });

    it('refuses to complete an encounter that has no diagnosis, after the write that locks its row', async () => {
      ownedBy();
      prisma.encounter.update.mockResolvedValue({
        ...encounter,
        status: EncounterStatus.COMPLETED,
        diagnoses: [],
      });

      const failure = service.update('encounter-1', {
        status: EncounterStatus.COMPLETED,
      });

      await expect(failure).rejects.toBeInstanceOf(BadRequestException);
      await expect(failure).rejects.toMatchObject({ response: needed });
      // The thrown error rolls the transaction back: the status stays. The
      // count is of the diagnoses that write returns, read after it took the
      // row lock, so a replacement of the list in flight is waited for.
      expect(prisma.encounter.update).toHaveBeenCalledTimes(1);
      expect(prisma.encounterDiagnosis.deleteMany).not.toHaveBeenCalled();
    });

    it('answers 409 ENCOUNTER_COMPLETED, not this 400, for a completed encounter', async () => {
      ownedBy();
      prisma.encounter.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('No record', {
          code: 'P2025',
          clientVersion: 'test',
        }),
      );
      prisma.encounter.findUnique.mockResolvedValueOnce({
        status: EncounterStatus.COMPLETED,
      } as never);

      await expect(
        service.update('encounter-1', { status: EncounterStatus.COMPLETED }),
      ).rejects.toMatchObject({ response: { code: 'ENCOUNTER_COMPLETED' } });
    });

    it('runs an edit at READ COMMITTED, whatever the database defaults to: the check counts committed diagnoses', async () => {
      ownedBy();
      prisma.encounter.update.mockResolvedValue({
        ...encounter,
        status: EncounterStatus.COMPLETED,
        diagnoses: list,
      });

      await service.update('encounter-1', {
        status: EncounterStatus.COMPLETED,
      });

      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        isolationLevel: 'ReadCommitted',
      });
    });

    it('asks nothing of an edit that does not complete: another status, none, or a cleared list', async () => {
      for (const input of [
        { status: EncounterStatus.IN_PROGRESS },
        { status: EncounterStatus.CANCELLED },
        { soapPlan: 'Rest' },
        { diagnoses: [] },
        { status: EncounterStatus.SCHEDULED, diagnoses: [] },
      ]) {
        ownedBy();
        prisma.encounter.update.mockResolvedValue(encounter);
        prisma.encounterDiagnosis.findMany.mockResolvedValue([]);

        await expect(
          service.update('encounter-1', input),
        ).resolves.toBeDefined();
      }
    });
  });
});
