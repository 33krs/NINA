import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { SimulatedPatientPostgresReader } from './simulated-patient-reader';

describe('SimulatedPatientPostgresReader', () => {
  it('uses simulated-only predicates for both listing and patient lookup', async () => {
    const list = jest.fn(async (sql: Prisma.Sql) => {
      void sql;
      return [];
    });
    const find = jest.fn(async (sql: Prisma.Sql) => {
      void sql;
      return [];
    });
    const reader = new SimulatedPatientPostgresReader({ list, find });
    expect(await reader.listSimulated()).toEqual([]);
    expect(await reader.isSimulated('patient')).toBe(false);
    expect(list.mock.calls[0][0].text).toMatch(/"isSimulated"\s*=\s*true/);
    expect(find.mock.calls[0][0].text).toMatch(/"isSimulated"\s*=\s*true/);
    expect(find.mock.calls[0][0].values).toEqual(['patient']);
  });
});
