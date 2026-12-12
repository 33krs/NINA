import { describe, expect, it, jest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  SimulatedImmunizationPostgresRepository,
  type SimulationTransaction,
} from './simulated-immunization-postgres';

describe('SimulatedImmunizationPostgresRepository', () => {
  it('uses separate parameterized storage and scopes reads by patient', async () => {
    const execute = jest.fn(async (query: Prisma.Sql) => {
      void query;
      return 1;
    });
    const query = jest.fn(async (query: Prisma.Sql) => {
      void query;
      return [];
    });
    const transaction = async <T>(
      work: (tx: SimulationTransaction) => Promise<T>,
    ): Promise<T> =>
      work({
        execute,
        queryPatient: async () => [],
        queryRecord: async () => [],
      });
    const repository = new SimulatedImmunizationPostgresRepository({
      query,
      transaction,
    });
    const record = {
      patientId: 'patient-1',
      vaccineCode: 'practice-vaccine',
      dateAdministered: '2026-01-01',
    };
    await repository.insert(record, 'actor');
    await repository.list(record.patientId);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toMatchObject({
      values: [record.patientId],
    });
  });
  it('turns the family link constraint into a conflict and writes no event', async () => {
    const execute = jest.fn(async (query: Prisma.Sql) => {
      void query;
      throw Object.assign(
        new Error(
          'violates foreign key constraint "Patient_familyId_isSimulated_fkey"',
        ),
        { code: 'P2010', meta: { code: '23503' } },
      );
    });
    const repository = new SimulatedImmunizationPostgresRepository({
      query: async () => [],
      transaction: async (work) =>
        work({
          execute,
          queryPatient: async () => [],
          queryRecord: async () => [],
        }),
    });

    await expect(
      repository.markPatientSimulated('patient-1', 'actor'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it('lets any other database failure through unchanged', async () => {
    const failure = Object.assign(new Error('connection lost'), {
      code: 'P1001',
    });
    const repository = new SimulatedImmunizationPostgresRepository({
      query: async () => [],
      transaction: async (work) =>
        work({
          execute: async () => {
            throw failure;
          },
          queryPatient: async () => [],
          queryRecord: async () => [],
        }),
    });

    await expect(
      repository.markPatientSimulated('patient-1', 'actor'),
    ).rejects.toBe(failure);
  });
  it('does not write an event when classification changes nothing', async () => {
    const execute = jest.fn(async (query: Prisma.Sql) => {
      void query;
      return 0;
    });
    const query = jest.fn(async (query: Prisma.Sql) => {
      void query;
      return [];
    });
    const transaction = async <T>(
      work: (tx: SimulationTransaction) => Promise<T>,
    ): Promise<T> =>
      work({
        execute,
        queryPatient: async () => [],
        queryRecord: async () => [],
      });
    const repository = new SimulatedImmunizationPostgresRepository({
      query,
      transaction,
    });
    expect(await repository.markPatientSimulated('missing', 'actor')).toBe(
      false,
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toMatchObject({ values: ['missing'] });
  });
});

describe('registration replay identity', () => {
  it('rejects every changed field, separates actors, and preserves legacy writes', async () => {
    const rows = new Map<
      string,
      { patientId: string; vaccineCode: string; dateAdministered: string }
    >();
    const events: unknown[] = [];
    const transaction = async <T>(
      work: (tx: SimulationTransaction) => Promise<T>,
    ): Promise<T> =>
      work({
        execute: async (query) => {
          if (query.sql.includes('INSERT INTO "SimulatedImmunization"')) {
            const [id, patientId, vaccineCode, dateAdministered] =
              query.values as string[];
            if (rows.has(id)) return 0;
            rows.set(id, { patientId, vaccineCode, dateAdministered });
          } else events.push(query.values);
          return 1;
        },
        queryPatient: async () => [],
        queryRecord: async (query) => {
          const row = rows.get(query.values[0] as string);
          return row ? [row] : [];
        },
      });
    const repository = new SimulatedImmunizationPostgresRepository({
      query: async () => [],
      transaction,
    });
    const record = {
      patientId: 'patient',
      vaccineCode: 'practice',
      dateAdministered: '2026-01-01',
    };
    const key = 'request-key';
    await repository.insert(record, 'actor', key);
    await repository.insert({ ...record }, 'actor', key);
    for (const change of [
      { patientId: 'other' },
      { vaccineCode: 'other' },
      { dateAdministered: '2026-01-02' },
    ]) {
      await expect(
        repository.insert({ ...record, ...change }, 'actor', key),
      ).rejects.toMatchObject({ status: 409 });
      expect(rows.size).toBe(1);
      expect(events).toHaveLength(1);
    }
    await repository.insert(record, 'other-actor', key);
    await repository.insert(record, 'actor');
    await repository.insert(record, 'actor');
    expect(rows.size).toBe(4);
    expect(events).toHaveLength(4);
  });
});
