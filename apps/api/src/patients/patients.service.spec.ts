import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { PATIENTS_PAGE_SIZE, PatientsService } from './patients.service';
import { paginated } from '../common/paginated';

describe('PatientsService', () => {
  const patient = {
    id: 'patient-id',
    rut: '12.345.678-9',
    firstName: 'Ada',
    lastName: 'Lovelace',
    dateOfBirth: new Date('1990-01-01T00:00:00.000Z'),
    familyId: null,
    createdAt: new Date('2024-01-01T00:00:00.000Z'),
    updatedAt: new Date('2024-01-01T00:00:00.000Z'),
  };

  const prisma = {
    patient: {
      create: jest.fn<() => Promise<unknown>>(),
      findMany: jest.fn<() => Promise<unknown>>(),
      count: jest.fn<() => Promise<unknown>>(),
      findUnique: jest.fn<() => Promise<unknown>>(),
      update: jest.fn<() => Promise<unknown>>(),
      delete: jest.fn<() => Promise<unknown>>(),
    },
    family: {
      findUnique: jest.fn<() => Promise<unknown>>(),
    },
    // The array form only awaits its operations, like the real client.
    $transaction: jest.fn<
      (operations: Promise<unknown>[], options?: unknown) => Promise<unknown[]>
    >(async (operations) => Promise.all(operations)),
  };

  let service: PatientsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PatientsService(prisma as never);
  });

  it('creates a patient and converts the birth date for Prisma', async () => {
    prisma.patient.create.mockResolvedValue(patient);

    await expect(
      service.create({
        rut: patient.rut,
        firstName: patient.firstName,
        lastName: patient.lastName,
        dateOfBirth: '1990-01-01T00:00:00.000Z',
      }),
    ).resolves.toEqual(patient);
    expect(prisma.patient.create).toHaveBeenCalledWith({
      data: {
        rut: patient.rut,
        firstName: patient.firstName,
        lastName: patient.lastName,
        dateOfBirth: new Date('1990-01-01T00:00:00.000Z'),
        isSimulated: true,
      },
    });
  });

  describe('family link', () => {
    const FAMILY_ID = '11111111-1111-4111-8111-111111111111';
    const newPatient = {
      rut: patient.rut,
      firstName: patient.firstName,
      lastName: patient.lastName,
      dateOfBirth: '1990-01-01T00:00:00.000Z',
    };

    it('links a new patient to a simulated family', async () => {
      prisma.family.findUnique.mockResolvedValue({ id: FAMILY_ID });
      prisma.patient.create.mockResolvedValue(patient);

      await service.create({ ...newPatient, familyId: FAMILY_ID });

      expect(prisma.family.findUnique).toHaveBeenCalledWith({
        where: { id: FAMILY_ID, isSimulated: true },
        select: { id: true },
      });
      expect(prisma.patient.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          familyId: FAMILY_ID,
          isSimulated: true,
        }),
      });
    });

    it('refuses a missing or real family on create and creates nothing', async () => {
      prisma.family.findUnique.mockResolvedValue(null);

      const attempt = service.create({ ...newPatient, familyId: FAMILY_ID });
      await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
      await expect(attempt).rejects.toMatchObject({
        response: {
          code: 'INVALID_FAMILY_REFERENCE',
          message: `Family with id ${FAMILY_ID} was not found`,
        },
      });
      expect(prisma.patient.create).not.toHaveBeenCalled();
    });

    it('does not look up a family when none is given', async () => {
      prisma.patient.create.mockResolvedValue(patient);
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.patient.update.mockResolvedValue(patient);

      await service.create(newPatient);
      await service.update('patient-id', { firstName: 'Grace' });

      expect(prisma.family.findUnique).not.toHaveBeenCalled();
    });

    it('keeps an explicit null familyId as before, without a lookup', async () => {
      prisma.patient.create.mockResolvedValue(patient);
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.patient.update.mockResolvedValue(patient);

      await service.create({ ...newPatient, familyId: null } as never);
      await service.update('patient-id', { familyId: null } as never);

      expect(prisma.family.findUnique).not.toHaveBeenCalled();
      expect(prisma.patient.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ familyId: null }),
      });
      expect(prisma.patient.update).toHaveBeenCalledWith({
        where: { id: 'patient-id', isSimulated: true },
        data: { familyId: null },
      });
    });

    it('links an existing patient to a simulated family', async () => {
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.family.findUnique.mockResolvedValue({ id: FAMILY_ID });
      prisma.patient.update.mockResolvedValue(patient);

      await service.update('patient-id', { familyId: FAMILY_ID });

      expect(prisma.patient.update).toHaveBeenCalledWith({
        where: { id: 'patient-id', isSimulated: true },
        data: { familyId: FAMILY_ID },
      });
    });

    it('refuses a missing or real family on update and changes nothing', async () => {
      prisma.patient.findUnique.mockResolvedValue(patient);
      prisma.family.findUnique.mockResolvedValue(null);

      await expect(
        service.update('patient-id', { familyId: FAMILY_ID }),
      ).rejects.toMatchObject({
        response: { code: 'INVALID_FAMILY_REFERENCE' },
      });
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it('reports a missing patient before judging the family', async () => {
      prisma.patient.findUnique.mockResolvedValue(null);

      await expect(
        service.update('missing', { familyId: FAMILY_ID }),
      ).rejects.toMatchObject({ response: { code: 'PATIENT_NOT_FOUND' } });
      expect(prisma.family.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('list and search', () => {
    const ORDER = [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }];

    beforeEach(() => {
      prisma.patient.findMany.mockResolvedValue([patient]);
      prisma.patient.count.mockResolvedValue(45);
    });

    it('returns the first page of simulated patients in a stable order', async () => {
      const result = await service.findAll({});

      expect(result).toEqual(
        paginated([patient], {
          total: 45,
          page: 1,
          pageSize: PATIENTS_PAGE_SIZE,
        }),
      );
      expect(prisma.patient.findMany).toHaveBeenCalledWith({
        where: { isSimulated: true },
        orderBy: ORDER,
        skip: 0,
        take: PATIENTS_PAGE_SIZE,
      });
      expect(prisma.patient.count).toHaveBeenCalledWith({
        where: { isSimulated: true },
      });
    });

    it('reads the page and its total in one repeatable-read transaction', async () => {
      await service.findAll({ page: 2 });

      // Two reads outside a snapshot could disagree after a concurrent write.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.$transaction).toHaveBeenCalledWith(
        [expect.anything(), expect.anything()],
        { isolationLevel: 'RepeatableRead' },
      );
    });

    it('skips the earlier pages', async () => {
      const result = await service.findAll({ page: 3 });

      expect(result.meta).toEqual({
        total: 45,
        page: 3,
        pageSize: PATIENTS_PAGE_SIZE,
      });
      expect(prisma.patient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          skip: 2 * PATIENTS_PAGE_SIZE,
          take: PATIENTS_PAGE_SIZE,
        }),
      );
    });

    it('matches every search term against the RUT or a name, ignoring case', async () => {
      await service.findAll({ search: '  ada   Lovelace ' });

      const term = (value: string) => ({
        OR: [
          { rut: { contains: value, mode: 'insensitive' } },
          { firstName: { contains: value, mode: 'insensitive' } },
          { lastName: { contains: value, mode: 'insensitive' } },
        ],
      });
      const where = {
        isSimulated: true,
        AND: [term('ada'), term('Lovelace')],
      };
      expect(prisma.patient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(prisma.patient.count).toHaveBeenCalledWith({ where });
    });

    it('searches wildcard characters literally by escaping them', async () => {
      await service.findAll({ search: '50%_\\x' });

      expect(prisma.patient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            isSimulated: true,
            AND: [
              {
                OR: [
                  { rut: { contains: '50\\%\\_\\\\x', mode: 'insensitive' } },
                  {
                    firstName: {
                      contains: '50\\%\\_\\\\x',
                      mode: 'insensitive',
                    },
                  },
                  {
                    lastName: {
                      contains: '50\\%\\_\\\\x',
                      mode: 'insensitive',
                    },
                  },
                ],
              },
            ],
          },
        }),
      );
    });

    it('ignores a blank search and never drops the simulated filter', async () => {
      await service.findAll({ search: '   ' });

      expect(prisma.patient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { isSimulated: true } }),
      );
    });
  });

  it('returns a not-found error for an unknown id', async () => {
    prisma.patient.findUnique.mockResolvedValue(null);

    await expect(service.findOne('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.findOne('missing')).rejects.toMatchObject({
      response: { code: 'PATIENT_NOT_FOUND' },
    });
  });

  it('treats a real patient as not found for every by-id operation', async () => {
    // A real patient never matches the simulated-only lookup, so Prisma returns null.
    prisma.patient.findUnique.mockResolvedValue(null);

    for (const operation of [
      () => service.findOne('real-patient-id'),
      () => service.update('real-patient-id', { firstName: 'Augusta' }),
      () => service.remove('real-patient-id'),
    ]) {
      await expect(operation()).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(prisma.patient.findUnique).toHaveBeenCalledWith({
      where: { id: 'real-patient-id', isSimulated: true },
    });
    expect(prisma.patient.update).not.toHaveBeenCalled();
    expect(prisma.patient.delete).not.toHaveBeenCalled();
  });

  it('updates and deletes a patient by id', async () => {
    prisma.patient.findUnique.mockResolvedValue(patient);
    prisma.patient.update.mockResolvedValue(patient);
    prisma.patient.delete.mockResolvedValue(patient);

    await expect(
      service.update('patient-id', { firstName: 'Augusta' }),
    ).resolves.toEqual(patient);
    expect(prisma.patient.update).toHaveBeenCalledWith({
      where: { id: 'patient-id', isSimulated: true },
      data: { firstName: 'Augusta' },
    });
    await expect(service.remove('patient-id')).resolves.toEqual(patient);
    expect(prisma.patient.delete).toHaveBeenCalledWith({
      where: { id: 'patient-id', isSimulated: true },
    });
  });
});
