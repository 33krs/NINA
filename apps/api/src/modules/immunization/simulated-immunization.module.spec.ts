import { describe, expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { SimulatedImmunizationModule } from './simulated-immunization.module';
import { SimulatedImmunizationStore } from './simulated-immunization-store';
import { SimulatedImmunizationPostgresRepository } from './simulated-immunization-postgres';

describe('SimulatedImmunizationModule', () => {
  it('connects the internal store and classification to Prisma', async () => {
    const execute = jest.fn(async (query: Prisma.Sql) => {
      void query;
      return 1;
    });
    // The registration reads the simulated patient for its RNI payload.
    const query = jest.fn(async (query: Prisma.Sql) =>
      query.sql.includes('"rut"')
        ? [
            {
              id: 'patient',
              rut: '11111111-1',
              firstName: 'Ana',
              lastName: 'Muñoz',
              dateOfBirth: new Date('1990-05-20T00:00:00.000Z'),
              identificationType: 'RUN',
              motherId: null,
              foreignDocumentNumber: null,
              foreignDocumentCountry: null,
            },
          ]
        : [],
    );
    const module = await Test.createTestingModule({
      imports: [SimulatedImmunizationModule],
    })
      .overrideProvider(PrismaService)
      .useValue({
        $queryRaw: query,
        $transaction: async (
          work: (tx: {
            $executeRaw: typeof execute;
            $queryRaw: typeof query;
          }) => Promise<unknown>,
        ) => work({ $executeRaw: execute, $queryRaw: query }),
      })
      .compile();
    const repository = module.get(SimulatedImmunizationPostgresRepository);
    const store = module.get(SimulatedImmunizationStore);
    expect(await repository.markPatientSimulated('patient', 'actor')).toBe(
      true,
    );
    await store.create(
      {
        patientId: 'patient',
        vaccineCode: 'practice',
        dateAdministered: '2026-01-01',
      },
      'actor',
    );
    expect(await store.findByPatient('patient')).toEqual([]);
    expect(execute).toHaveBeenCalledTimes(4);
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0][0].values).toEqual(['patient']);
    await module.close();
  });
});
