import { describe, expect, it, jest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NotFoundException } from '@nestjs/common';
import { buildRniPayload } from './rni-payload';
import {
  SimulatedImmunizationPostgresRepository,
  type SimulationTransaction,
} from './simulated-immunization-postgres';

const PATIENT = {
  id: 'patient-1',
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
};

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
        queryPayloadPatient: async () => [PATIENT],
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
  it('refuses a passive patient before writing anything, reading it under a share lock', async () => {
    const execute = jest.fn(async (query: Prisma.Sql) => {
      void query;
      return 1;
    });
    const reads: Prisma.Sql[] = [];
    const repository = new SimulatedImmunizationPostgresRepository({
      query: async () => [],
      transaction: async (work) =>
        work({
          execute,
          queryPatient: async () => [],
          queryPayloadPatient: async (query) => {
            reads.push(query);
            return [{ ...PATIENT, status: 'PASSIVE' as const }];
          },
          queryRecord: async () => [],
        }),
    });

    const refused = await repository
      .insert(
        {
          patientId: 'patient-1',
          vaccineCode: 'practice-vaccine',
          dateAdministered: '2026-01-01',
        },
        'actor',
      )
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toMatchObject({
      code: 'PATIENT_PASSIVE',
    });
    expect(execute).not.toHaveBeenCalled();
    // FOR SHARE is what makes the check atomic with the insert.
    expect(reads[0].sql).toMatch(/FOR SHARE/);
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
          queryPayloadPatient: async () => [PATIENT],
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
          queryPayloadPatient: async () => [PATIENT],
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
        queryPayloadPatient: async () => [PATIENT],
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
      {
        patientId: string;
        vaccineCode: string;
        dateAdministered: string;
        payloadRNI: unknown;
      }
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
            rows.set(id, {
              patientId,
              vaccineCode,
              dateAdministered,
              payloadRNI: null,
            });
          } else events.push(query.values);
          return 1;
        },
        queryPatient: async () => [],
        queryPayloadPatient: async (query) => [
          { ...PATIENT, id: query.values[0] as string },
        ],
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

describe('RNI payload on registration', () => {
  const record = {
    patientId: 'patient-1',
    vaccineCode: 'practice-vaccine',
    dateAdministered: '2026-03-14',
  };

  it('reads the simulated patient and stores its payload with the record, in one transaction', async () => {
    const calls: string[] = [];
    const execute = jest.fn(async (query: Prisma.Sql) => {
      calls.push(
        query.sql.includes('"SimulatedImmunization"') ? 'record' : 'event',
      );
      return 1;
    });
    const queryPayloadPatient = jest.fn(async (query: Prisma.Sql) => {
      calls.push('patient');
      void query;
      return [PATIENT];
    });
    let transactions = 0;
    const repository = new SimulatedImmunizationPostgresRepository({
      query: async () => [],
      transaction: async (work) => {
        transactions++;
        return work({
          execute,
          queryPatient: async () => [],
          queryPayloadPatient,
          queryRecord: async () => [],
        });
      },
    });

    const created = await repository.insert(record, 'actor');

    expect(transactions).toBe(1);
    expect(calls).toEqual(['patient', 'record', 'event']);
    const lookup = queryPayloadPatient.mock.calls[0][0];
    expect(lookup.values).toEqual(['patient-1']);
    expect(lookup.sql).toContain('"isSimulated" = true');
    const insert = execute.mock.calls[0][0];
    const payload = buildRniPayload({ id: created.id, ...record }, PATIENT);
    expect(JSON.parse(insert.values[4] as string)).toEqual(payload);
    expect(insert.sql).toContain('"payloadRNI"');
    expect(created).toEqual({ id: created.id, ...record, payloadRNI: payload });
  });

  it('refuses a missing or real patient before writing anything', async () => {
    const execute = jest.fn(async (query: Prisma.Sql) => {
      void query;
      return 1;
    });
    const repository = new SimulatedImmunizationPostgresRepository({
      query: async () => [],
      transaction: async (work) =>
        work({
          execute,
          queryPatient: async () => [],
          queryPayloadPatient: async () => [],
          queryRecord: async () => [],
        }),
    });

    await expect(repository.insert(record, 'actor')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it('answers a replayed registration with the stored record and payload, writing nothing', async () => {
    const stored = { ...record, payloadRNI: { stored: true } };
    const execute = jest.fn(async (query: Prisma.Sql) => {
      void query;
      return 0;
    });
    const repository = new SimulatedImmunizationPostgresRepository({
      query: async () => [],
      transaction: async (work) =>
        work({
          execute,
          queryPatient: async () => [],
          queryPayloadPatient: async () => [PATIENT],
          queryRecord: async () => [stored],
        }),
    });

    const replayed = await repository.insert(record, 'actor', 'key');

    expect(replayed).toEqual({ id: replayed.id, ...stored });
    expect(replayed.id).toMatch(/^retry:/);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  const passiveRepository = (stored: unknown[]) => {
    const execute = jest.fn(async (query: Prisma.Sql) => {
      void query;
      return 1;
    });
    const repository = new SimulatedImmunizationPostgresRepository({
      query: async () => [],
      transaction: async (work) =>
        work({
          execute,
          queryPatient: async () => [],
          queryPayloadPatient: async () => [
            { ...PATIENT, status: 'PASSIVE' as const },
          ],
          queryRecord: async () => stored as never,
        }),
    });
    return { repository, execute };
  };

  it('answers the replay of a registration made before the passivation, writing nothing', async () => {
    const stored = { ...record, payloadRNI: { stored: true } };
    const { repository, execute } = passiveRepository([stored]);

    const replayed = await repository.insert(record, 'actor', 'key');

    expect(replayed).toEqual({ id: replayed.id, ...stored });
    expect(replayed.id).toMatch(/^retry:/);
    expect(execute).not.toHaveBeenCalled();
  });

  it('refuses a keyed registration of a passive patient that has no stored record, or a different one', async () => {
    for (const stored of [[], [{ ...record, vaccineCode: 'other' }]]) {
      const { repository, execute } = passiveRepository(stored);

      const refused = await repository
        .insert(record, 'actor', 'key')
        .catch((error: unknown) => error);

      expect(refused).toBeInstanceOf(ConflictException);
      expect((refused as ConflictException).getResponse()).toMatchObject({
        code: 'PATIENT_PASSIVE',
      });
      expect(execute).not.toHaveBeenCalled();
    }
  });
});
