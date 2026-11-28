import { describe, expect, it, jest } from '@jest/globals';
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
    ): Promise<T> => work({ execute, queryPatient: async () => [] });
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
    ): Promise<T> => work({ execute, queryPatient: async () => [] });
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
