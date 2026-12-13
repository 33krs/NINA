import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';
import {
  IMMUNIZATIONS_PAGE_SIZE,
  ImmunizationService,
} from './immunization.service';
import type { SimulatedImmunizationPostgresRepository } from './simulated-immunization-postgres';

const PATIENT = '44444444-4444-4444-8444-444444444444';
const ACTOR = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('ImmunizationService', () => {
  const record = {
    id: 'record-1',
    patientId: PATIENT,
    vaccineCode: 'practice-vaccine',
    dateAdministered: '2026-03-14',
    payloadRNI: { schema: 'nina.rni-simulated/v1' },
  };
  const insert = jest.fn(async () => record);
  const repository = {
    insert,
  } as unknown as SimulatedImmunizationPostgresRepository;
  const findUnique = jest.fn<(query: unknown) => Promise<unknown>>();
  const findMany = jest.fn<(query: unknown) => Promise<unknown[]>>();
  const count = jest.fn<(query: unknown) => Promise<number>>();
  const transaction = jest.fn(
    async (operations: Promise<unknown>[], options: unknown) => {
      void options;
      return Promise.all(operations);
    },
  );
  const prisma = {
    patient: { findUnique },
    simulatedImmunization: { findMany, count },
    $transaction: transaction,
  } as unknown as PrismaService;
  const service = new ImmunizationService(prisma, repository);

  beforeEach(() => {
    jest.clearAllMocks();
    findUnique.mockResolvedValue({ id: PATIENT });
    findMany.mockResolvedValue([record]);
    count.mockResolvedValue(41);
  });

  describe('register', () => {
    it('stores the record with its payload through the shared repository and returns it', async () => {
      const created = await service.register(
        PATIENT,
        { vaccineCode: 'practice-vaccine', dateAdministered: '2026-03-14' },
        ACTOR,
      );

      expect(created).toEqual(record);
      expect(insert).toHaveBeenCalledWith(
        {
          patientId: PATIENT,
          vaccineCode: 'practice-vaccine',
          dateAdministered: '2026-03-14',
        },
        ACTOR,
      );
    });

    it('lets the repository answer 404 for a real or missing patient', async () => {
      insert.mockRejectedValueOnce(new NotFoundException() as never);

      await expect(
        service.register(
          PATIENT,
          { vaccineCode: 'v', dateAdministered: '2026-03-14' },
          ACTOR,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('listForPatient', () => {
    it('reads one page, newest first, with a stable tie-break, in one snapshot', async () => {
      const page = await service.listForPatient(PATIENT, 3);

      expect(page).toEqual({
        items: [record],
        meta: { total: 41, page: 3, pageSize: IMMUNIZATIONS_PAGE_SIZE },
      });
      expect(IMMUNIZATIONS_PAGE_SIZE).toBe(20);
      expect(findMany).toHaveBeenCalledWith({
        where: { patientId: PATIENT },
        select: {
          id: true,
          patientId: true,
          vaccineCode: true,
          dateAdministered: true,
          payloadRNI: true,
        },
        orderBy: [{ dateAdministered: 'desc' }, { id: 'desc' }],
        skip: 40,
        take: 20,
      });
      expect(count).toHaveBeenCalledWith({ where: { patientId: PATIENT } });
      expect(transaction.mock.calls[0][1]).toEqual({
        isolationLevel: 'RepeatableRead',
      });
    });

    it('reads the first page by default', async () => {
      await service.listForPatient(PATIENT);

      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 0, take: 20 }),
      );
    });

    it('answers 404 PATIENT_NOT_FOUND for a real or missing patient without reading records', async () => {
      findUnique.mockResolvedValue(null);

      await expect(service.listForPatient(PATIENT)).rejects.toMatchObject({
        status: 404,
        response: { code: 'PATIENT_NOT_FOUND' },
      });
      expect(findUnique).toHaveBeenCalledWith({
        where: { id: PATIENT, isSimulated: true },
        select: { id: true },
      });
      expect(findMany).not.toHaveBeenCalled();
    });
  });
});
