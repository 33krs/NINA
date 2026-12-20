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
import { Prisma } from '@prisma/client';
import { AppModule } from '../../app.module';
import { chileDay } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { diagnosisByCode } from '../encounters/diagnosis-catalog';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ROLES = ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const;
const token = (role: string) => `${role.toLowerCase()}.access.token`;
const ACTOR = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const ADULT = '44444444-4444-4444-8444-444444444444';
const REAL = '55555555-5555-4555-8555-555555555555';
const MISSING = '99999999-9999-4999-8999-999999999999';
const PROBLEM = '88888888-8888-4888-8888-888888888888';
const DAY_MS = 24 * 60 * 60 * 1000;

type Body = { data?: unknown; meta?: unknown; error?: unknown };
type PatientLookup = { where: { id: string; isSimulated?: boolean } };

const I10_NAME = diagnosisByCode('I10')?.name;

/**
 * The real application module and the real service over an in-memory database
 * double: only the simulated adult exists for the patient lookup and the row
 * lock, and what each test sets decides the rest.
 */
describe('patient health problems over HTTP', () => {
  const births: Record<string, string> = {
    [ADULT]: '1990-05-10T00:00:00.000Z',
  };
  // What the patient row lock reads: the status of the simulated patient.
  const lock: { status: 'ACTIVE' | 'PASSIVE' } = { status: 'ACTIVE' };
  const problemRows = jest.fn<
    () => Promise<{ status: string; startedOn: string }[]>
  >(async () => []);
  const stored = {
    id: PROBLEM,
    code: 'I10',
    status: 'ACTIVE',
    startedOn: new Date('2026-03-01T00:00:00.000Z'),
    resolvedOn: null,
  };
  const prisma = {
    patient: {
      findUnique: jest.fn(async ({ where }: PatientLookup) =>
        births[where.id] && where.isSimulated !== false
          ? { id: where.id, dateOfBirth: new Date(births[where.id]) }
          : null,
      ),
    },
    healthProblem: {
      create: jest.fn<
        (args: { data: Record<string, unknown> }) => Promise<unknown>
      >(async ({ data }) => ({ ...stored, ...data })),
      update: jest.fn<
        (args: { data: Record<string, unknown> }) => Promise<unknown>
      >(async ({ data }) => ({ ...stored, ...data })),
      findMany: jest.fn<(query: unknown) => Promise<unknown[]>>(async () => [
        stored,
      ]),
      count: jest.fn<(query: unknown) => Promise<number>>(async () => 1),
    },
    // Two queries share this double: the patient's row lock, which every write
    // transaction runs first, and the lock of the problem row.
    $queryRaw: jest.fn(
      async (strings: TemplateStringsArray, ...values: unknown[]) =>
        strings.join('?').includes('FROM "Patient"')
          ? births[values[0] as string]
            ? [{ status: lock.status }]
            : []
          : problemRows(),
    ),
    $transaction: jest.fn(async (work: unknown) =>
      typeof work === 'function'
        ? (work as (tx: unknown) => Promise<unknown>)(prisma)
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
    lock.status = 'ACTIVE';
    problemRows.mockImplementation(async () => [
      { status: 'ACTIVE', startedOn: '2026-03-01' },
    ]);
  });

  afterAll(async () => app?.close());

  const send = async (
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    role: string | null = 'STUDENT',
  ) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(method === 'POST'
          ? { origin: ORIGIN, 'x-nina-csrf-protection': '1' }
          : {}),
        ...(role ? { cookie: `__Host-nina-access=${token(role)}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const add = (id: string, body: unknown, role?: string | null) =>
    send('POST', `/patients/${id}/problems`, body, role);
  const resolve = (
    id: string,
    problemId: string,
    // Every POST of the API must be JSON (the admission policy refuses the
    // rest with 403), so a resolution with nothing to say sends `{}`.
    body: unknown = {},
    role?: string | null,
  ) =>
    send('POST', `/patients/${id}/problems/${problemId}/resolve`, body, role);
  const list = (id: string, query = '', role?: string | null) =>
    send('GET', `/patients/${id}/problems${query}`, undefined, role);
  const writes = () =>
    prisma.healthProblem.create.mock.calls.length +
    prisma.healthProblem.update.mock.calls.length;
  const errorOf = (body: Body) =>
    body.error as {
      code: string;
      details?: { field: string; message: string }[];
    };
  const fields = (body: Body) => [
    ...new Set((errorOf(body).details ?? []).map((detail) => detail.field)),
  ];
  const daysFromNow = (days: number) =>
    chileDay(new Date(Date.now() + days * DAY_MS));

  describe('POST /patients/:id/problems', () => {
    it('stores a problem of the catalog and answers it', async () => {
      const result = await add(ADULT, { code: 'I10', startedOn: '2026-03-01' });

      expect(result.status).toBe(201);
      expect(prisma.healthProblem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            patientId: ADULT,
            code: 'I10',
            startedOn: new Date('2026-03-01T00:00:00.000Z'),
            recordedById: ACTOR,
          },
        }),
      );
      expect(result.body).toEqual({
        data: {
          id: PROBLEM,
          code: 'I10',
          name: I10_NAME,
          status: 'ACTIVE',
          startedOn: '2026-03-01',
          resolvedOn: null,
        },
      });
    });

    it('starts the problem today when no day is sent', async () => {
      const before = chileDay(new Date());
      const result = await add(ADULT, { code: 'I10' });
      const after = chileDay(new Date());

      expect(result.status).toBe(201);
      const { startedOn } = result.body.data as { startedOn: string };
      expect([before, after]).toContain(startedOn);
    });

    it.each(ROLES)('lets a %s add a problem', async (role) => {
      const result = await add(ADULT, { code: 'I10' }, role);

      expect(result.status).toBe(201);
    });

    it('answers 401 without a session and writes nothing', async () => {
      const result = await add(ADULT, { code: 'I10' }, null);

      expect(result.status).toBe(401);
      expect(writes()).toBe(0);
    });

    it.each([
      ['no code', {}, ['code']],
      ['a numeric code', { code: 10 }, ['code']],
      ['a code outside the catalog', { code: 'ZZZ' }, ['code']],
      ['a lowercase code', { code: 'i10' }, ['code']],
      ['a null start day', { code: 'I10', startedOn: null }, ['startedOn']],
      [
        'a numeric start day',
        { code: 'I10', startedOn: 20260301 },
        ['startedOn'],
      ],
      [
        'an impossible start day',
        { code: 'I10', startedOn: '2026-02-30' },
        ['startedOn'],
      ],
      [
        'an unpadded start day',
        { code: 'I10', startedOn: '2026-3-1' },
        ['startedOn'],
      ],
      [
        'a start day with a time',
        { code: 'I10', startedOn: '2026-03-01T00:00:00Z' },
        ['startedOn'],
      ],
      [
        'a start day in the future',
        { code: 'I10', startedOn: daysFromNow(2) },
        ['startedOn'],
      ],
      [
        'a start day before the birth',
        { code: 'I10', startedOn: '1990-05-09' },
        ['startedOn'],
      ],
      [
        'a wrong code and a wrong day',
        { code: 'ZZZ', startedOn: '2026-02-30' },
        ['code', 'startedOn'],
      ],
      ['a status of its own', { code: 'I10', status: 'RESOLVED' }, ['status']],
      [
        'an author of its own',
        { code: 'I10', recordedById: ACTOR },
        ['recordedById'],
      ],
    ])('answers 400 for %s and writes nothing', async (_name, body, wrong) => {
      const result = await add(ADULT, body);

      expect(result.status).toBe(400);
      expect(fields(result.body)).toEqual(wrong);
      expect(writes()).toBe(0);
    });

    it('answers 400 for a patient id that is not a UUID', async () => {
      const result = await add('not-a-uuid', { code: 'I10' });

      expect(result.status).toBe(400);
      expect(writes()).toBe(0);
    });

    it('answers 404 for a real or missing patient', async () => {
      for (const id of [REAL, MISSING]) {
        const result = await add(id, { code: 'I10' });
        expect(result.status).toBe(404);
        expect(errorOf(result.body).code).toBe('PATIENT_NOT_FOUND');
      }
      expect(writes()).toBe(0);
    });

    it('answers 409 PATIENT_PASSIVE for a passive patient', async () => {
      lock.status = 'PASSIVE';

      const result = await add(ADULT, { code: 'I10' });

      expect(result.status).toBe(409);
      expect(errorOf(result.body).code).toBe('PATIENT_PASSIVE');
      expect(writes()).toBe(0);
    });

    it('answers 409 PROBLEM_ALREADY_ACTIVE when the code is already active', async () => {
      prisma.healthProblem.create.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      const result = await add(ADULT, { code: 'I10' });

      expect(result.status).toBe(409);
      expect(errorOf(result.body).code).toBe('PROBLEM_ALREADY_ACTIVE');
    });
  });

  describe('POST /patients/:id/problems/:problemId/resolve', () => {
    it('resolves the problem and answers it', async () => {
      const result = await resolve(ADULT, PROBLEM, {
        resolvedOn: '2026-04-01',
      });

      expect(result.status).toBe(200);
      expect(prisma.healthProblem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: PROBLEM },
          data: {
            status: 'RESOLVED',
            resolvedOn: new Date('2026-04-01T00:00:00.000Z'),
            resolvedById: ACTOR,
          },
        }),
      );
      expect(result.body).toEqual({
        data: {
          id: PROBLEM,
          code: 'I10',
          name: I10_NAME,
          status: 'RESOLVED',
          startedOn: '2026-03-01',
          resolvedOn: '2026-04-01',
        },
      });
    });

    it('resolves today when the body is empty', async () => {
      const before = chileDay(new Date());
      const result = await resolve(ADULT, PROBLEM);
      const after = chileDay(new Date());

      expect(result.status).toBe(200);
      const { resolvedOn } = result.body.data as { resolvedOn: string };
      expect([before, after]).toContain(resolvedOn);
    });

    it.each([
      ['a null day', { resolvedOn: null }],
      ['a numeric day', { resolvedOn: 20260401 }],
      ['an impossible day', { resolvedOn: '2026-02-30' }],
      ['a day in the future', { resolvedOn: daysFromNow(2) }],
      ['a day before the problem started', { resolvedOn: '2026-02-28' }],
      ['an unknown field', { resolvedOn: '2026-04-01', status: 'ACTIVE' }],
    ])('answers 400 for %s and writes nothing', async (_name, body) => {
      const result = await resolve(ADULT, PROBLEM, body);

      expect(result.status).toBe(400);
      expect(errorOf(result.body).details?.length).toBeGreaterThan(0);
      expect(writes()).toBe(0);
    });

    it('answers 400 for ids that are not UUIDs', async () => {
      expect((await resolve('not-a-uuid', PROBLEM)).status).toBe(400);
      expect((await resolve(ADULT, 'not-a-uuid')).status).toBe(400);
      expect(writes()).toBe(0);
    });

    it('answers 401 without a session', async () => {
      const result = await resolve(ADULT, PROBLEM, {}, null);

      expect(result.status).toBe(401);
      expect(writes()).toBe(0);
    });

    it("answers 404 PROBLEM_NOT_FOUND for a problem that is not the patient's", async () => {
      problemRows.mockImplementation(async () => []);

      const result = await resolve(ADULT, PROBLEM);

      expect(result.status).toBe(404);
      expect(errorOf(result.body).code).toBe('PROBLEM_NOT_FOUND');
      expect(writes()).toBe(0);
    });

    it('answers 404 PATIENT_NOT_FOUND for a real or missing patient', async () => {
      for (const id of [REAL, MISSING]) {
        const result = await resolve(id, PROBLEM);
        expect(result.status).toBe(404);
        expect(errorOf(result.body).code).toBe('PATIENT_NOT_FOUND');
      }
    });

    it('answers 409 PATIENT_PASSIVE for a passive patient', async () => {
      lock.status = 'PASSIVE';

      const result = await resolve(ADULT, PROBLEM);

      expect(result.status).toBe(409);
      expect(errorOf(result.body).code).toBe('PATIENT_PASSIVE');
      expect(writes()).toBe(0);
    });

    it('answers 409 PROBLEM_ALREADY_RESOLVED for a resolved problem', async () => {
      problemRows.mockImplementation(async () => [
        { status: 'RESOLVED', startedOn: '2026-03-01' },
      ]);

      const result = await resolve(ADULT, PROBLEM);

      expect(result.status).toBe(409);
      expect(errorOf(result.body).code).toBe('PROBLEM_ALREADY_RESOLVED');
      expect(writes()).toBe(0);
    });
  });

  describe('GET /patients/:id/problems', () => {
    it('answers the problems of the page with their names and the meta', async () => {
      prisma.healthProblem.count.mockResolvedValueOnce(51);

      const result = await list(ADULT, '?page=2');

      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        data: [
          {
            id: PROBLEM,
            code: 'I10',
            name: I10_NAME,
            status: 'ACTIVE',
            startedOn: '2026-03-01',
            resolvedOn: null,
          },
        ],
        meta: { total: 51, page: 2, pageSize: 50 },
      });
      expect(prisma.healthProblem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 50, take: 50 }),
      );
    });

    it('answers page 1 when no page is asked', async () => {
      const result = await list(ADULT);

      expect(result.status).toBe(200);
      expect((result.body.meta as { page: number }).page).toBe(1);
    });

    it.each(['?page=0', '?page=abc', '?page=1.5', '?page=1e2', '?limit=5'])(
      'answers 400 for the query %s',
      async (query) => {
        const result = await list(ADULT, query);

        expect(result.status).toBe(400);
        expect(prisma.healthProblem.findMany).not.toHaveBeenCalled();
      },
    );

    it('reads a passive patient too', async () => {
      lock.status = 'PASSIVE';

      const result = await list(ADULT);

      expect(result.status).toBe(200);
    });

    it.each(ROLES)('lets a %s read the list', async (role) => {
      expect((await list(ADULT, '', role)).status).toBe(200);
    });

    it('answers 404 for a real or missing patient', async () => {
      for (const id of [REAL, MISSING]) {
        const result = await list(id);
        expect(result.status).toBe(404);
        expect(errorOf(result.body).code).toBe('PATIENT_NOT_FOUND');
      }
      expect(prisma.healthProblem.findMany).not.toHaveBeenCalled();
    });

    it('answers 401 without a session', async () => {
      expect((await list(ADULT, '', null)).status).toBe(401);
    });
  });

  describe('GET /patients/:id/risk', () => {
    const risk = (id: string, role?: string | null) =>
      send('GET', `/patients/${id}/risk`, undefined, role);
    const activeCodes = (...codes: string[]) =>
      prisma.healthProblem.findMany.mockResolvedValueOnce(
        codes.map((code) => ({ code })),
      );

    it('answers the level and the counted conditions to every clinical role', async () => {
      for (const role of ROLES) {
        const result = await risk(ADULT, role);

        expect(result.status).toBe(200);
        expect(result.body).toEqual({
          data: {
            level: 'G1',
            conditions: [{ code: 'I10', name: I10_NAME }],
          },
        });
      }
    });

    it('answers G0 with no conditions when no chronic problem is active', async () => {
      activeCodes('J06.9', 'R51');

      const result = await risk(ADULT);

      expect(result.status).toBe(200);
      expect(result.body).toEqual({ data: { level: 'G0', conditions: [] } });
    });

    it('answers G3 from three chronic problems, ordered by code', async () => {
      activeCodes('J45.9', 'I10', 'E11.9', 'R51');

      const result = await risk(ADULT);

      expect(result.status).toBe(200);
      expect(result.body.data).toMatchObject({ level: 'G3' });
      expect(
        (result.body.data as { conditions: { code: string }[] }).conditions.map(
          ({ code }) => code,
        ),
      ).toEqual(['E11.9', 'I10', 'J45.9']);
    });

    it('reads only the active problems of that patient', async () => {
      await risk(ADULT);

      expect(prisma.healthProblem.findMany).toHaveBeenCalledWith({
        where: { patientId: ADULT, status: 'ACTIVE' },
        select: { code: true },
      });
    });

    it('reads a passive patient without taking any lock or opening a transaction', async () => {
      lock.status = 'PASSIVE';

      const result = await risk(ADULT);

      expect(result.status).toBe(200);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('answers 404 PATIENT_NOT_FOUND for a real patient and a missing one, reading no problems', async () => {
      for (const id of [REAL, MISSING]) {
        const result = await risk(id);

        expect(result.status).toBe(404);
        expect(errorOf(result.body).code).toBe('PATIENT_NOT_FOUND');
      }
      expect(prisma.healthProblem.findMany).not.toHaveBeenCalled();
    });

    it('answers 400 for an id that is not a UUID', async () => {
      const result = await send('GET', '/patients/not-a-uuid/risk');

      expect(result.status).toBe(400);
      expect(prisma.patient.findUnique).not.toHaveBeenCalled();
    });

    it('answers 401 without a session', async () => {
      const result = await risk(ADULT, null);

      expect(result.status).toBe(401);
      expect(prisma.patient.findUnique).not.toHaveBeenCalled();
    });

    it('is read-only: no other verb is routed and nothing is written', async () => {
      const result = await send('POST', `/patients/${ADULT}/risk`, {});

      expect(result.status).toBe(404);
      expect(writes()).toBe(0);
    });
  });

  describe('GET /patients/:id/ges', () => {
    const CHILD = '11111111-1111-4111-8111-111111111111';
    const ELDER = '22222222-2222-4222-8222-222222222222';
    const ges = (id: string, role?: string | null) =>
      send('GET', `/patients/${id}/ges`, undefined, role);
    const activeCodes = (...codes: string[]) =>
      prisma.healthProblem.findMany.mockResolvedValueOnce(
        codes.map((code) => ({ code })),
      );
    /** A birth day this many (fractional) years before today, so the age is its floor. */
    const bornYearsAgo = (years: number) =>
      `${daysFromNow(-Math.round(years * 365.25))}T00:00:00.000Z`;
    const guaranteed = (body: Body) =>
      (body.data as { guarantees: { code: string }[] }).guarantees.map(
        ({ code }) => code,
      );

    it('answers the guarantee of an active covered problem to every clinical role', async () => {
      for (const role of ROLES) {
        const result = await ges(ADULT, role);

        expect(result.status).toBe(200);
        expect(result.body).toEqual({
          data: {
            guarantees: [
              {
                code: 'I10',
                name: I10_NAME,
                gesProblem:
                  'Hipertensión arterial primaria o esencial en personas de 15 años y más',
              },
            ],
          },
        });
      }
    });

    it('answers the covered problems of an adult, ordered by code, and leaves the others out', async () => {
      // J18.9 needs 65 years, J45.9 is not mapped and R51 has no guarantee.
      activeCodes('R51', 'J45.9', 'J18.9', 'I10', 'E11.9');

      const result = await ges(ADULT);

      expect(result.status).toBe(200);
      expect(guaranteed(result.body)).toEqual(['E11.9', 'I10']);
    });

    it('answers no guarantees for an adult with no covered problem', async () => {
      activeCodes('J06.9', 'R51');

      const result = await ges(ADULT);

      expect(result.status).toBe(200);
      expect(result.body).toEqual({ data: { guarantees: [] } });
    });

    it('leaves out what the age does not cover: a patient of 14 keeps only diabetes', async () => {
      births[CHILD] = bornYearsAgo(14.5);
      try {
        activeCodes('I10', 'F32.0', 'E03.9', 'E11.9');

        const result = await ges(CHILD);

        expect(result.status).toBe(200);
        expect(guaranteed(result.body)).toEqual(['E11.9']);
      } finally {
        delete births[CHILD];
      }
    });

    it('adds the pneumonia from 65 years', async () => {
      births[ELDER] = bornYearsAgo(70.5);
      try {
        activeCodes('J18.9', 'I10');

        const result = await ges(ELDER);

        expect(guaranteed(result.body)).toEqual(['I10', 'J18.9']);
      } finally {
        delete births[ELDER];
      }
    });

    it('reads only the active problems of that patient', async () => {
      await ges(ADULT);

      expect(prisma.healthProblem.findMany).toHaveBeenCalledWith({
        where: { patientId: ADULT, status: 'ACTIVE' },
        select: { code: true },
      });
    });

    it('reads a passive patient without taking any lock or opening a transaction', async () => {
      lock.status = 'PASSIVE';

      const result = await ges(ADULT);

      expect(result.status).toBe(200);
      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('answers 404 PATIENT_NOT_FOUND for a real patient and a missing one, reading no problems', async () => {
      for (const id of [REAL, MISSING]) {
        const result = await ges(id);

        expect(result.status).toBe(404);
        expect(errorOf(result.body).code).toBe('PATIENT_NOT_FOUND');
      }
      expect(prisma.healthProblem.findMany).not.toHaveBeenCalled();
    });

    it('answers 400 for an id that is not a UUID', async () => {
      const result = await send('GET', '/patients/not-a-uuid/ges');

      expect(result.status).toBe(400);
      expect(prisma.patient.findUnique).not.toHaveBeenCalled();
    });

    it('answers 401 without a session', async () => {
      const result = await ges(ADULT, null);

      expect(result.status).toBe(401);
      expect(prisma.patient.findUnique).not.toHaveBeenCalled();
    });

    it('is read-only: no other verb is routed and nothing is written', async () => {
      const result = await send('POST', `/patients/${ADULT}/ges`, {});

      expect(result.status).toBe(404);
      expect(writes()).toBe(0);
    });
  });
});
