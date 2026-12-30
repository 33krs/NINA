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
    beforeEach(() => {
      findUnique.mockResolvedValue({
        dateOfBirth: new Date('1990-05-20T00:00:00.000Z'),
      });
    });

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
        // No request key, and no pending assignment to fulfil.
        undefined,
        undefined,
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
        items: [{ ...record, vaccineName: 'practice-vaccine' }],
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

  describe('scheduleOf', () => {
    const patientRow = {
      dateOfBirth: new Date('2026-01-15T00:00:00.000Z'),
      gestationalWeeksAtBirth: 34,
      birthWeightGrams: null as number | null,
    };
    const dose = (
      schedule: Awaited<ReturnType<typeof service.scheduleOf>>,
      code: string,
      n: number,
    ) => schedule.doses.find((d) => d.code === code && d.dose === n);

    it('reads the patient and every registration in one snapshot, and computes the calendar from them', async () => {
      findUnique.mockResolvedValue(patientRow);
      findMany.mockResolvedValue([
        { vaccineCode: 'BCG', dateAdministered: '2026-01-16' },
      ]);

      const schedule = await service.scheduleOf(
        PATIENT,
        new Date('2026-03-20T15:00:00.000Z'),
      );

      expect(findUnique).toHaveBeenCalledWith({
        where: { id: PATIENT, isSimulated: true },
        select: {
          dateOfBirth: true,
          gestationalWeeksAtBirth: true,
          birthWeightGrams: true,
        },
      });
      expect(findMany).toHaveBeenCalledWith({
        where: { patientId: PATIENT },
        select: { vaccineCode: true, dateAdministered: true },
      });
      expect(transaction.mock.calls[0][1]).toEqual({
        isolationLevel: 'RepeatableRead',
      });
      expect(schedule).toMatchObject({ applies: true, premature: true });
      expect(dose(schedule, 'BCG', 1)).toMatchObject({
        status: 'DONE',
        administeredOn: '2026-01-16',
      });
      expect(dose(schedule, 'PCV', 3)).toMatchObject({ ageMonths: 6 });
    });

    it('passes the birth weight of the patient to the calendar: the BCG waits under 2000 g', async () => {
      findMany.mockResolvedValue([]);
      const today = new Date('2026-03-20T15:00:00.000Z');

      findUnique.mockResolvedValue({ ...patientRow, birthWeightGrams: 1800 });
      const light = await service.scheduleOf(PATIENT, today);
      findUnique.mockResolvedValue({ ...patientRow, birthWeightGrams: 2000 });
      const usual = await service.scheduleOf(PATIENT, today);

      expect(dose(light, 'BCG', 1)?.status).toBe('DEFERRED');
      expect(dose(usual, 'BCG', 1)?.status).toBe('OVERDUE');
    });

    it('takes today as the calendar day on a Chile clock, not the UTC day', async () => {
      findUnique.mockResolvedValue(patientRow);
      findMany.mockResolvedValue([]);

      // 02:00 UTC on March 15 is still March 14 in Chile.
      const beforeDue = await service.scheduleOf(
        PATIENT,
        new Date('2026-03-15T02:00:00.000Z'),
      );
      const onDue = await service.scheduleOf(
        PATIENT,
        new Date('2026-03-15T12:00:00.000Z'),
      );

      expect(dose(beforeDue, 'HEXAVALENT', 1)?.status).toBe('UPCOMING');
      expect(dose(onDue, 'HEXAVALENT', 1)?.status).toBe('DUE');
    });

    it('answers 404 PATIENT_NOT_FOUND for a real or missing patient', async () => {
      findUnique.mockResolvedValue(null);

      await expect(service.scheduleOf(PATIENT)).rejects.toMatchObject({
        status: 404,
        response: { code: 'PATIENT_NOT_FOUND' },
      });
    });
  });
});
