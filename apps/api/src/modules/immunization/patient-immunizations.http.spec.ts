import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { buildRniPayload } from './rni-payload';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ROLES = ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const;
const ACTOR = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const token = (role: string) => `${role.toLowerCase()}.access.token`;
const SIMULATED = '44444444-4444-4444-8444-444444444444';
const REAL = '55555555-5555-4555-8555-555555555555';
const PATIENT_ROW = {
  id: SIMULATED,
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
};

type PatientLookup = { where: { id: string; isSimulated?: boolean } };

/** What the vaccination calendar reads of the simulated patient (born in 2026, at term). */
const CALENDAR_PATIENT = {
  id: SIMULATED,
  dateOfBirth: new Date('2026-01-15T00:00:00.000Z'),
  gestationalWeeksAtBirth: null as number | null,
  birthWeightGrams: null as number | null,
};

/**
 * The real application module, service and repository over an in-memory
 * database double: only the simulated patient is found, by the Prisma lookup
 * (with the simulated filter) and by the repository's raw lookup.
 */
describe('patient immunizations over HTTP', () => {
  const stored = {
    id: 'record-1',
    patientId: SIMULATED,
    vaccineCode: 'practice-vaccine',
    dateAdministered: '2026-03-14',
    payloadRNI: null,
  };
  const execute = jest.fn(async (query: Prisma.Sql) => {
    void query;
    return 1;
  });
  const queryRaw = jest.fn(async (query: Prisma.Sql) =>
    query.sql.includes('FROM "Patient"') &&
    query.sql.includes('"isSimulated" = true') &&
    query.values[0] === SIMULATED
      ? [PATIENT_ROW]
      : [],
  );
  const prisma = {
    patient: {
      findUnique: jest.fn(async ({ where }: PatientLookup) =>
        where.id === SIMULATED && where.isSimulated === true
          ? CALENDAR_PATIENT
          : null,
      ),
    },
    simulatedImmunization: {
      findMany: jest.fn<(query: unknown) => Promise<unknown[]>>(async () => [
        stored,
      ]),
      count: jest.fn<(query: unknown) => Promise<number>>(async () => 21),
    },
    $queryRaw: queryRaw,
    $transaction: jest.fn(async (work: unknown) =>
      typeof work === 'function'
        ? (work as (tx: unknown) => Promise<unknown>)({
            $executeRaw: execute,
            $queryRaw: queryRaw,
          })
        : Promise.all(work as Promise<unknown>[]),
    ),
  };
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.withAccessBoundary(() => ({
          verifier: {
            verifySession: async (value: unknown) => {
              const role = ROLES.find(
                (candidate) => token(candidate) === value,
              );
              return role
                ? {
                    sessionId: '0f8fad5b-d9cb-469f-a165-70867728950e',
                    account: {
                      id: ACTOR,
                      username: role.toLowerCase(),
                      role,
                      authVersion: 0,
                    },
                  }
                : null;
            },
          },
          admission: new BrowserRequestPolicy(ORIGIN),
        })),
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider('APPOINTMENT_REDIS')
      .useValue({ isOpen: false })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterAll(async () => app?.close());

  type Body = { data?: unknown; meta?: unknown; error?: unknown };
  const list = async (id: string, role?: string, query = '') => {
    const response = await fetch(
      `${url}/patients/${id}/immunizations${query}`,
      { headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {} },
    );
    return { status: response.status, body: (await response.json()) as Body };
  };
  const register = async (
    id: string,
    body: unknown,
    role: string | null = 'STUDENT',
    headers: Record<string, string> = {
      origin: ORIGIN,
      'x-nina-csrf-protection': '1',
    },
  ) => {
    const response = await fetch(`${url}/patients/${id}/immunizations`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(role ? { cookie: `__Host-nina-access=${token(role)}` } : {}),
        ...headers,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const valid = {
    vaccineCode: 'practice-vaccine',
    dateAdministered: '2026-03-14',
  };
  const writes = () => execute.mock.calls.length;

  describe('GET /patients/:id/immunizations', () => {
    it('answers 401 without a session and never reaches the database', async () => {
      const result = await list(SIMULATED);

      expect(result.status).toBe(401);
      expect(prisma.patient.findUnique).not.toHaveBeenCalled();
      expect(prisma.simulatedImmunization.findMany).not.toHaveBeenCalled();
    });

    it.each(ROLES)('lists a page for %s', async (role) => {
      const result = await list(SIMULATED, role, '?page=2');

      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        data: [{ ...stored, vaccineName: 'practice-vaccine' }],
        meta: { total: 21, page: 2, pageSize: 20 },
      });
      expect(prisma.simulatedImmunization.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { patientId: SIMULATED },
          skip: 20,
          take: 20,
        }),
      );
    });

    it('answers 404 PATIENT_NOT_FOUND for a real patient without reading records', async () => {
      const result = await list(REAL, 'ADMIN');

      expect(result.status).toBe(404);
      expect(result.body).toEqual({
        error: {
          statusCode: 404,
          code: 'PATIENT_NOT_FOUND',
          message: 'Patient not found',
        },
      });
      expect(prisma.simulatedImmunization.findMany).not.toHaveBeenCalled();
    });

    it.each([['?page=0'], ['?page=abc'], ['?size=5']])(
      'refuses the query %s',
      async (query) => {
        const result = await list(SIMULATED, 'STUDENT', query);

        expect(result.status).toBe(400);
        expect(result.body.error).toMatchObject({ code: 'VALIDATION_FAILED' });
        expect(prisma.simulatedImmunization.findMany).not.toHaveBeenCalled();
      },
    );

    it('refuses an id that is not a UUID', async () => {
      const result = await list('not-a-uuid', 'STUDENT');

      expect(result.status).toBe(400);
      expect(prisma.patient.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('GET /patients/:id/vaccination-schedule', () => {
    const schedule = async (id: string, role?: string) => {
      const response = await fetch(
        `${url}/patients/${id}/vaccination-schedule`,
        {
          headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {},
        },
      );
      return {
        status: response.status,
        body: (await response.json()) as {
          data?: {
            applies: boolean;
            premature: boolean;
            doses: Array<{
              code: string;
              dose: number;
              dueOn: string;
              status: string;
              administeredOn: string | null;
            }>;
          };
          error?: unknown;
        },
      };
    };
    const bcg = {
      ...stored,
      vaccineCode: 'BCG',
      dateAdministered: '2026-01-16',
    };

    it('answers 401 without a session and never reaches the database', async () => {
      const result = await schedule(SIMULATED);

      expect(result.status).toBe(401);
      expect(prisma.patient.findUnique).not.toHaveBeenCalled();
      expect(prisma.simulatedImmunization.findMany).not.toHaveBeenCalled();
    });

    it.each(ROLES)(
      'computes the calendar for %s from the patient and its registrations',
      async (role) => {
        prisma.simulatedImmunization.findMany.mockResolvedValueOnce([
          stored,
          bcg,
        ]);

        const result = await schedule(SIMULATED, role);

        expect(result.status).toBe(200);
        expect(result.body.data).toMatchObject({
          applies: true,
          premature: false,
        });
        const doses = result.body.data?.doses ?? [];
        expect(doses).toHaveLength(18);
        expect(doses.find((d) => d.code === 'BCG')).toMatchObject({
          status: 'DONE',
          administeredOn: '2026-01-16',
        });
        expect(
          doses.find((d) => d.code === 'HEXAVALENT' && d.dose === 1),
        ).toMatchObject({ dueOn: '2026-03-15', administeredOn: null });
        expect(prisma.simulatedImmunization.findMany).toHaveBeenCalledWith({
          where: { patientId: SIMULATED },
          select: { vaccineCode: true, dateAdministered: true },
        });
      },
    );

    it('adds the premature dose for a patient born under 37 weeks', async () => {
      prisma.patient.findUnique.mockResolvedValueOnce({
        ...CALENDAR_PATIENT,
        gestationalWeeksAtBirth: 33,
      });

      const result = await schedule(SIMULATED, 'STUDENT');

      expect(result.body.data).toMatchObject({ premature: true });
      expect(result.body.data?.doses).toHaveLength(19);
    });

    it('reads the birth weight of the patient and defers the BCG under 2000 g', async () => {
      // A newborn of thirty days, so the deferral holds whatever day this runs.
      const thirtyDaysAgo = new Date(
        `${new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10)}T00:00:00.000Z`,
      );
      prisma.patient.findUnique.mockClear();
      prisma.patient.findUnique.mockResolvedValueOnce({
        ...CALENDAR_PATIENT,
        dateOfBirth: thirtyDaysAgo,
        birthWeightGrams: 1800,
      });

      const result = await schedule(SIMULATED, 'STUDENT');

      expect(result.status).toBe(200);
      const doses = result.body.data?.doses ?? [];
      expect(doses.find((d) => d.code === 'BCG')?.status).toBe('DEFERRED');
      // Thirty days old: the 7 days of the hepatitis B at birth have passed.
      expect(doses.find((d) => d.code === 'HEPB')?.status).toBe('LAPSED');
      expect(prisma.patient.findUnique).toHaveBeenCalledWith({
        where: { id: SIMULATED, isSimulated: true },
        select: {
          dateOfBirth: true,
          gestationalWeeksAtBirth: true,
          birthWeightGrams: true,
        },
      });
    });

    it('answers 404 PATIENT_NOT_FOUND for a real patient', async () => {
      const result = await schedule(REAL, 'ADMIN');

      expect(result.status).toBe(404);
      expect(result.body).toEqual({
        error: {
          statusCode: 404,
          code: 'PATIENT_NOT_FOUND',
          message: 'Patient not found',
        },
      });
    });

    it('takes no lock and writes nothing: the read is a snapshot of two reads', async () => {
      const result = await schedule(SIMULATED, 'INSTRUCTOR');

      expect(result.status).toBe(200);
      expect(writes()).toBe(0);
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Array), {
        isolationLevel: 'RepeatableRead',
      });
    });

    it('refuses an id that is not a UUID', async () => {
      const result = await schedule('not-a-uuid', 'STUDENT');

      expect(result.status).toBe(400);
      expect(prisma.patient.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('POST /patients/:id/immunizations', () => {
    it.each(ROLES)(
      'registers for %s: 201 with the record and its payload, audited with the actor',
      async (role) => {
        const result = await register(SIMULATED, valid, role);

        expect(result.status).toBe(201);
        const data = result.body.data as { id: string; payloadRNI: unknown };
        expect(data).toEqual({
          id: data.id,
          patientId: SIMULATED,
          ...valid,
          payloadRNI: buildRniPayload({ id: data.id, ...valid }, PATIENT_ROW),
        });
        expect(writes()).toBe(2);
        const [insert, event] = execute.mock.calls.map(([query]) => query);
        expect(insert.values.slice(0, 4)).toEqual([
          data.id,
          SIMULATED,
          valid.vaccineCode,
          valid.dateAdministered,
        ]);
        expect(event.values).toContain(ACTOR);
        expect(event.sql).toContain('IMMUNIZATION_CREATED');
      },
    );

    it('answers 401 without a session and writes nothing', async () => {
      const result = await register(SIMULATED, valid, null);

      expect(result.status).toBe(401);
      expect(writes()).toBe(0);
    });

    it.each([
      ['without the CSRF marker', { origin: ORIGIN }],
      [
        'from another origin',
        { origin: 'https://evil.test', 'x-nina-csrf-protection': '1' },
      ],
    ])('answers 403 %s and writes nothing', async (_name, headers) => {
      const result = await register(SIMULATED, valid, 'STUDENT', headers);

      expect(result.status).toBe(403);
      expect(writes()).toBe(0);
    });

    it('answers 404 PATIENT_NOT_FOUND for a real patient and writes nothing', async () => {
      const result = await register(REAL, valid, 'ADMIN');

      expect(result.status).toBe(404);
      expect(result.body).toEqual({
        error: {
          statusCode: 404,
          code: 'PATIENT_NOT_FOUND',
          message: 'Patient not found',
        },
      });
      expect(writes()).toBe(0);
    });

    it('accepts a vaccine code of exactly 120 characters', async () => {
      const result = await register(SIMULATED, {
        ...valid,
        vaccineCode: 'v'.repeat(120),
      });

      expect(result.status).toBe(201);
    });

    it.each([
      ['a blank vaccine code', { ...valid, vaccineCode: '   ' }],
      ['an empty vaccine code', { ...valid, vaccineCode: '' }],
      [
        'a vaccine code over 120 characters',
        { ...valid, vaccineCode: 'v'.repeat(121) },
      ],
      ['a control character', { ...valid, vaccineCode: 'bad\tcode' }],
      ['a DEL character', { ...valid, vaccineCode: 'bad\u007fcode' }],
      ['a numeric vaccine code', { ...valid, vaccineCode: 7 }],
      ['an impossible date', { ...valid, dateAdministered: '2026-02-30' }],
      [
        'a date in another format',
        { ...valid, dateAdministered: '14/03/2026' },
      ],
      ['a timestamp', { ...valid, dateAdministered: '2026-03-14T00:00:00Z' }],
      ['no date', { vaccineCode: 'practice-vaccine' }],
      ['no vaccine code', { dateAdministered: '2026-03-14' }],
      ['a patientId in the body', { ...valid, patientId: SIMULATED }],
    ])(
      'answers 400 VALIDATION_FAILED for %s and writes nothing',
      async (_name, body) => {
        const result = await register(SIMULATED, body);

        expect(result.status).toBe(400);
        expect(result.body.error).toMatchObject({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
        });
        expect(writes()).toBe(0);
      },
    );

    it('refuses an id that is not a UUID', async () => {
      const result = await register('not-a-uuid', valid);

      expect(result.status).toBe(400);
      expect(writes()).toBe(0);
    });
  });
});
