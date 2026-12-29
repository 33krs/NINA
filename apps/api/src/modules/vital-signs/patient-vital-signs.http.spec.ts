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
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ROLES = ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const;
const token = (role: string) => `${role.toLowerCase()}.access.token`;
const ACTOR = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const SIMULATED = '44444444-4444-4444-8444-444444444444';
const REAL = '55555555-5555-4555-8555-555555555555';
const ENCOUNTER = '66666666-6666-4666-8666-666666666666';

type PatientLookup = { where: { id: string; isSimulated?: boolean } };
type Body = { data?: unknown; meta?: unknown; error?: unknown };

const EMPTY_SIGNS = {
  weightKg: null,
  heightCm: null,
  systolicMmHg: null,
  diastolicMmHg: null,
  heartRateBpm: null,
  respiratoryRatePerMin: null,
  temperatureC: null,
  temperatureSite: null,
  oxygenSaturationPct: null,
  capillaryGlucoseMgDl: null,
  waistCm: null,
  headCircumferenceCm: null,
  painScale: null,
};

/**
 * The real application module and the real service over an in-memory database
 * double: a patient lookup that includes the simulated filter finds only the
 * simulated patient, and the encounter lock query answers what each test sets.
 */
describe('patient vital signs over HTTP', () => {
  const stored = {
    id: 'r1',
    patientId: SIMULATED,
    encounterId: null,
    recordedById: ACTOR,
    recordedAt: '2026-12-15T10:00:00.000Z',
    ...EMPTY_SIGNS,
    weightKg: 70,
    heightCm: 175,
    systolicMmHg: 150,
    diastolicMmHg: 85,
  };
  const encounterRows = jest.fn<() => Promise<{ status: string }[]>>(
    async () => [],
  );
  // What the patient row lock reads: the status of the simulated patient.
  const lock: { status: 'ACTIVE' | 'PASSIVE' } = { status: 'ACTIVE' };
  const prisma = {
    patient: {
      findUnique: jest.fn(async ({ where }: PatientLookup) =>
        where.id === SIMULATED && where.isSimulated === true
          ? { id: SIMULATED }
          : null,
      ),
    },
    vitalSignsReading: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'r2',
        recordedAt: '2026-12-15T11:00:00.000Z',
        ...EMPTY_SIGNS,
        ...data,
      })),
      findMany: jest.fn<(query: unknown) => Promise<unknown[]>>(async () => [
        stored,
      ]),
      count: jest.fn<(query: unknown) => Promise<number>>(async () => 21),
    },
    // Two queries share this double: the patient's row lock, which every write
    // transaction runs first, and the encounter lock.
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) =>
      strings.join('?').includes('FROM "Patient"')
        ? [{ status: lock.status }]
        : encounterRows(),
    ),
    $transaction: jest.fn(async (work: unknown) =>
      typeof work === 'function'
        ? (work as (tx: unknown) => Promise<unknown>)(prisma)
        : Promise.all(work as Promise<unknown>[]),
    ),
  };
  // The encounter lock queries, apart from the patient's own row lock.
  const encounterLockQueries = () =>
    prisma.$queryRaw.mock.calls.filter(
      ([strings]) => !strings.join('?').includes('FROM "Patient"'),
    );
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
    lock.status = 'ACTIVE';
    encounterRows.mockImplementation(async () => []);
  });

  afterAll(async () => app?.close());

  const list = async (id: string, role?: string, query = '') => {
    const response = await fetch(`${url}/patients/${id}/vital-signs${query}`, {
      headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {},
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const record = async (
    id: string,
    body: unknown,
    role: string | null = 'STUDENT',
  ) => {
    const response = await fetch(`${url}/patients/${id}/vital-signs`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        ...(role ? { cookie: `__Host-nina-access=${token(role)}` } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const writes = () => prisma.vitalSignsReading.create.mock.calls.length;
  // One field can break several rules (a text weight is neither a number nor
  // in range), so compare the distinct fields named.
  const validationFields = (body: Body) => [
    ...new Set(
      (body.error as { details: { field: string }[] }).details.map(
        (detail) => detail.field,
      ),
    ),
  ];

  describe('POST /patients/:id/vital-signs', () => {
    it('answers 409 PATIENT_PASSIVE for a passive patient and never writes', async () => {
      lock.status = 'PASSIVE';

      const result = await record(SIMULATED, { heartRateBpm: 70 });

      expect(result).toEqual({
        status: 409,
        body: {
          error: {
            statusCode: 409,
            code: 'PATIENT_PASSIVE',
            message:
              'The patient is passive: reactivate it to record anything new',
          },
        },
      });
      expect(prisma.vitalSignsReading.create).not.toHaveBeenCalled();
    });

    it('answers 401 without a session and never writes', async () => {
      const result = await record(SIMULATED, { heartRateBpm: 70 }, null);

      expect(result.status).toBe(401);
      expect(writes()).toBe(0);
    });

    it.each(ROLES)(
      'records a reading for %s with its BMI and alerts',
      async (role) => {
        const result = await record(
          SIMULATED,
          {
            weightKg: 70,
            heightCm: 175,
            systolicMmHg: 150,
            diastolicMmHg: 85,
            temperatureC: 38.2,
            temperatureSite: 'AXILLARY',
          },
          role,
        );

        expect(result.status).toBe(201);
        expect(result.body.data).toMatchObject({
          id: 'r2',
          patientId: SIMULATED,
          encounterId: null,
          recordedById: ACTOR,
          weightKg: 70,
          temperatureSite: 'AXILLARY',
          bmi: 22.9,
          alerts: ['HIGH_BLOOD_PRESSURE', 'FEVER'],
        });
        expect(result.body.data).not.toHaveProperty('patientSimulated');
        expect(prisma.vitalSignsReading.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: {
              patientId: SIMULATED,
              encounterId: null,
              recordedById: ACTOR,
              weightKg: 70,
              heightCm: 175,
              systolicMmHg: 150,
              diastolicMmHg: 85,
              temperatureC: 38.2,
              temperatureSite: 'AXILLARY',
            },
          }),
        );
        expect(encounterLockQueries()).toHaveLength(0);
      },
    );

    it('records the head circumference of a baby', async () => {
      const result = await record(SIMULATED, { headCircumferenceCm: 40.5 });

      expect(result.status).toBe(201);
      expect(result.body.data).toMatchObject({
        headCircumferenceCm: 40.5,
        bmi: null,
        alerts: [],
      });
      expect(prisma.vitalSignsReading.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ headCircumferenceCm: 40.5 }),
        }),
      );
    });

    it.each([
      ['an empty body', {}, ['vitalSigns']],
      [
        'a head circumference under 20 cm',
        { headCircumferenceCm: 19.9 },
        ['headCircumferenceCm'],
      ],
      [
        'a head circumference over 65 cm',
        { headCircumferenceCm: 65.1 },
        ['headCircumferenceCm'],
      ],
      [
        'a head circumference with two decimals',
        { headCircumferenceCm: 40.25 },
        ['headCircumferenceCm'],
      ],
      [
        'a saturation above 100',
        { oxygenSaturationPct: 101 },
        ['oxygenSaturationPct'],
      ],
      ['a weight in pounds', { weightKg: 400 }, ['weightKg']],
      ['a decimal heart rate', { heartRateBpm: 72.5 }, ['heartRateBpm']],
      [
        'a temperature with two decimals',
        { temperatureC: 36.55, temperatureSite: 'ORAL' },
        ['temperatureC'],
      ],
      ['a text weight', { weightKg: '70' }, ['weightKg']],
      [
        'an unknown site',
        { temperatureC: 36.5, temperatureSite: 'FOREHEAD' },
        ['temperatureSite'],
      ],
      ['half a blood pressure', { systolicMmHg: 120 }, ['diastolicMmHg']],
      [
        'systolic not above diastolic',
        { systolicMmHg: 80, diastolicMmHg: 90 },
        ['systolicMmHg'],
      ],
      [
        'a temperature without site',
        { temperatureC: 36.5 },
        ['temperatureSite'],
      ],
      ['an unknown field', { heartRateBpm: 70, bmi: 22 }, ['bmi']],
      [
        'an encounter id that is not a UUID',
        { heartRateBpm: 70, encounterId: 'e1' },
        ['encounterId'],
      ],
    ])(
      'refuses %s with a field-level 400 and never writes',
      async (_, body, fields) => {
        const result = await record(SIMULATED, body);

        expect(result.status).toBe(400);
        expect(result.body.error).toMatchObject({
          statusCode: 400,
          code: 'VALIDATION_FAILED',
        });
        expect(validationFields(result.body)).toEqual(fields);
        expect(writes()).toBe(0);
      },
    );

    it.each([
      ['a real', REAL],
      ['a missing', '77777777-7777-4777-8777-777777777777'],
    ])(
      'answers the same 404 for %s patient and never writes',
      async (_, id) => {
        const result = await record(id, { heartRateBpm: 70 });

        expect(result).toEqual({
          status: 404,
          body: {
            error: {
              statusCode: 404,
              code: 'PATIENT_NOT_FOUND',
              message: 'Patient not found',
            },
          },
        });
        expect(writes()).toBe(0);
      },
    );

    it('links the reading to an open encounter of that patient', async () => {
      encounterRows.mockImplementation(async () => [{ status: 'IN_PROGRESS' }]);

      const result = await record(SIMULATED, {
        encounterId: ENCOUNTER,
        heartRateBpm: 110,
      });

      expect(result.status).toBe(201);
      expect(result.body.data).toMatchObject({
        encounterId: ENCOUNTER,
        heartRateBpm: 110,
        bmi: null,
        alerts: ['TACHYCARDIA'],
      });
      expect(encounterLockQueries()).toHaveLength(1);
      const [sql, ...values] = encounterLockQueries()[0] as unknown as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(sql.join('?')).toMatch(/FOR SHARE/);
      expect(values).toEqual([ENCOUNTER, SIMULATED]);
    });

    it("answers 404 ENCOUNTER_NOT_FOUND for another patient's or a missing encounter", async () => {
      const result = await record(SIMULATED, {
        encounterId: ENCOUNTER,
        heartRateBpm: 70,
      });

      expect(result).toEqual({
        status: 404,
        body: {
          error: {
            statusCode: 404,
            code: 'ENCOUNTER_NOT_FOUND',
            message: 'Encounter not found',
          },
        },
      });
      expect(writes()).toBe(0);
    });

    it('answers 409 ENCOUNTER_COMPLETED for a completed encounter', async () => {
      encounterRows.mockImplementation(async () => [{ status: 'COMPLETED' }]);

      const result = await record(SIMULATED, {
        encounterId: ENCOUNTER,
        heartRateBpm: 70,
      });

      expect(result).toEqual({
        status: 409,
        body: {
          error: {
            statusCode: 409,
            code: 'ENCOUNTER_COMPLETED',
            message: 'A completed encounter cannot receive new vital signs',
          },
        },
      });
      expect(writes()).toBe(0);
    });
  });

  describe('GET /patients/:id/vital-signs', () => {
    it('answers 401 without a session and never reads', async () => {
      const result = await list(SIMULATED);

      expect(result.status).toBe(401);
      expect(prisma.vitalSignsReading.findMany).not.toHaveBeenCalled();
    });

    it.each(ROLES)('lists a page, newest first, for %s', async (role) => {
      const result = await list(SIMULATED, role, '?page=2');

      expect(result).toEqual({
        status: 200,
        body: {
          data: [{ ...stored, bmi: 22.9, alerts: ['HIGH_BLOOD_PRESSURE'] }],
          meta: { total: 21, page: 2, pageSize: 20 },
        },
      });
      expect(prisma.vitalSignsReading.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { patientId: SIMULATED },
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          skip: 20,
          take: 20,
        }),
      );
    });

    it('answers 404 PATIENT_NOT_FOUND for a real patient without reading', async () => {
      const result = await list(REAL, 'ADMIN');

      expect(result.status).toBe(404);
      expect(result.body.error).toMatchObject({ code: 'PATIENT_NOT_FOUND' });
      expect(prisma.vitalSignsReading.findMany).not.toHaveBeenCalled();
    });

    it('refuses an id that is not a UUID', async () => {
      const result = await list('not-a-uuid', 'ADMIN');

      expect(result.status).toBe(400);
      expect(prisma.vitalSignsReading.findMany).not.toHaveBeenCalled();
    });
  });
});
