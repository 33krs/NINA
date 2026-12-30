import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  SimulatedImmunizationPostgresRepository,
  type SimulationTransaction,
} from './simulated-immunization-postgres';

describe('simulation audit', () => {
  it('records the actor and immunization inside one transaction', async () => {
    const execute = jest.fn(async (sql: Prisma.Sql) => {
      void sql;
      return 1;
    });
    const query = jest.fn(async (sql: Prisma.Sql) => {
      void sql;
      return [];
    });
    let transactions = 0;
    const transaction = async <T>(
      work: (tx: SimulationTransaction) => Promise<T>,
    ): Promise<T> => {
      transactions++;
      return work({
        execute,
        queryPatient: async () => [],
        queryPayloadPatient: async () => [
          {
            id: 'patient',
            rut: '11111111-1',
            firstName: 'Ana',
            lastName: 'Muñoz',
            dateOfBirth: new Date('1990-05-20T00:00:00.000Z'),
            identificationType: 'RUN' as const,
            motherId: null,
            motherName: null,
            motherRut: null,
            foreignDocumentNumber: null,
            foreignDocumentCountry: null,
            status: 'ACTIVE' as const,
          },
        ],
        queryRecord: async () => [],
      });
    };
    const repository = new SimulatedImmunizationPostgresRepository({
      query,
      transaction,
    });
    await repository.insert(
      {
        patientId: 'patient',
        vaccineCode: 'practice',
        dateAdministered: '2026-01-01',
      },
      'actor',
    );
    expect(transactions).toBe(1);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[1][0].values).toContain('actor');
  });
});
