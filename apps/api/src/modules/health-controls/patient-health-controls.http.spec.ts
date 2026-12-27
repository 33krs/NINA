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
import { publicDefinition } from './health-control-definitions';
import { GENERAL_CONTROL } from './definitions/general-control';
import { PRACTICE_ADULT_CONTROL } from './definitions/practice-adult';
import { SUPERVISION_CONTROL } from './definitions/supervision-control';
import { addDays, chileDay } from '../../common/calendar-day';
import { controlWindow } from '../supervision-calendar/supervision-calendar';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ROLES = ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const;
const token = (role: string) => `${role.toLowerCase()}.access.token`;
const ACTOR = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const ADULT = '44444444-4444-4444-8444-444444444444';
const CHILD = '33333333-3333-4333-8333-333333333333';
const BABY = '77777777-7777-4777-8777-777777777777';
const REAL = '55555555-5555-4555-8555-555555555555';
const ENCOUNTER = '66666666-6666-4666-8666-666666666666';

type PatientLookup = { where: { id: string; isSimulated?: boolean } };
type Body = { data?: unknown; meta?: unknown; error?: unknown };

// 100 days old whatever day the spec runs: the periods of its controls are
// computed from it, never typed as dates.
const TODAY = chileDay(new Date());
const BABY_BORN = new Date(
  `${addDays(new Date(`${TODAY}T00:00:00.000Z`), -100)}T00:00:00.000Z`,
);

const ANSWERS = {
  performedBy: 'NURSE',
  observations: '  Control de prueba  ',
};

/**
 * The real application module and the real service over an in-memory database
 * double: a patient lookup that includes the simulated filter finds only the
 * simulated adult and child, and the encounter lock query answers what each
 * test sets.
 */
describe('patient health controls over HTTP', () => {
  const stored = {
    id: 'h1',
    patientId: ADULT,
    encounterId: null,
    recordedById: ACTOR,
    recordedAt: '2026-12-16T10:00:00.000Z',
    definitionId: 'practice-adult',
    definitionVersion: 1,
    answers: { smoker: false, physicalActivity: 'OCCASIONAL' },
  };
  const encounterRows = jest.fn<() => Promise<{ status: string }[]>>(
    async () => [],
  );
  const births: Record<string, string> = {
    [ADULT]: '1990-05-10T00:00:00.000Z',
    [CHILD]: '2020-05-10T00:00:00.000Z',
    [BABY]: BABY_BORN.toISOString(),
  };
  // What the patient row lock reads: the status of the simulated patient.
  const lock: { status: 'ACTIVE' | 'PASSIVE' } = { status: 'ACTIVE' };
  const prisma = {
    patient: {
      findUnique: jest.fn(async ({ where }: PatientLookup) =>
        births[where.id] && where.isSimulated === true
          ? { id: where.id, dateOfBirth: new Date(births[where.id]) }
          : null,
      ),
    },
    healthControlRecord: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'h2',
        recordedAt: '2026-12-16T11:00:00.000Z',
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

  const get = async (path: string, role: string | null = 'STUDENT') => {
    const response = await fetch(`${url}${path}`, {
      headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {},
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const record = async (
    id: string,
    body: unknown,
    role: string | null = 'STUDENT',
  ) => {
    const response = await fetch(`${url}/patients/${id}/health-controls`, {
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
  const writes = () => prisma.healthControlRecord.create.mock.calls.length;
  const errorOf = (body: Body) =>
    body.error as {
      code: string;
      details?: { field: string; message: string }[];
    };
  const fields = (body: Body) => [
    ...new Set((errorOf(body).details ?? []).map((detail) => detail.field)),
  ];

  describe('GET /patients/:id/health-controls/available', () => {
    it('offers an adult the general control', async () => {
      const result = await get(`/patients/${ADULT}/health-controls/available`);

      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        data: [publicDefinition(GENERAL_CONTROL)],
      });
    });

    it('offers a child the supervision control too, without its check', async () => {
      const result = await get(`/patients/${CHILD}/health-controls/available`);

      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        data: [
          publicDefinition(GENERAL_CONTROL),
          publicDefinition(SUPERVISION_CONTROL),
        ],
      });
      expect(JSON.stringify(result.body)).not.toContain('check');
    });

    it('answers 404 for a real or missing patient', async () => {
      for (const id of [REAL, '99999999-9999-4999-8999-999999999999']) {
        const result = await get(`/patients/${id}/health-controls/available`);
        expect(result.status).toBe(404);
        expect(errorOf(result.body).code).toBe('PATIENT_NOT_FOUND');
      }
    });

    it('answers 401 without a session', async () => {
      const result = await get(
        `/patients/${ADULT}/health-controls/available`,
        null,
      );

      expect(result.status).toBe(401);
    });
  });

  describe('POST /patients/:id/health-controls', () => {
    it('stores validated answers with the definition version and returns it with its fields', async () => {
      const result = await record(ADULT, {
        definitionId: 'general-control',
        answers: ANSWERS,
      });

      expect(result.status).toBe(201);
      expect(prisma.healthControlRecord.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            patientId: ADULT,
            encounterId: null,
            recordedById: ACTOR,
            definitionId: 'general-control',
            definitionVersion: 1,
            answers: {
              performedBy: 'NURSE',
              observations: 'Control de prueba',
            },
          },
        }),
      );
      expect(result.body).toEqual({
        data: {
          id: 'h2',
          patientId: ADULT,
          encounterId: null,
          recordedById: ACTOR,
          recordedAt: '2026-12-16T11:00:00.000Z',
          definitionId: 'general-control',
          definitionVersion: 1,
          title: 'Control de salud',
          fields: GENERAL_CONTROL.fields,
          answers: {
            performedBy: 'NURSE',
            observations: 'Control de prueba',
          },
          score: null,
        },
      });
    });

    describe('the supervision control', () => {
      const three = controlWindow('CONTROL_3M', BABY_BORN);
      const two = controlWindow('CONTROL_2M', BABY_BORN);
      const supervision = (answers: Record<string, unknown>) =>
        record(BABY, { definitionId: 'supervision-control', answers });

      it('stores the control and the day it was done, inside the periods of the control', async () => {
        const result = await supervision({
          control: 'CONTROL_3M',
          performedOn: three?.from,
        });

        expect(result.status).toBe(201);
        expect(prisma.healthControlRecord.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              patientId: BABY,
              definitionId: 'supervision-control',
              definitionVersion: 1,
              answers: { control: 'CONTROL_3M', performedOn: three?.from },
            }),
          }),
        );
        expect(result.body).toMatchObject({
          data: { title: 'Control de supervisión de salud', score: null },
        });
      });

      it('refuses a day outside the periods of the control, naming the field, and never writes', async () => {
        const after = addDays(new Date(`${two?.to}T00:00:00.000Z`), 1);
        const result = await supervision({
          control: 'CONTROL_2M',
          performedOn: after,
        });

        expect(result.status).toBe(400);
        expect(errorOf(result.body).details).toEqual([
          {
            field: 'answers.performedOn',
            message: `performedOn must be from ${two?.from} to ${two?.to}, the periods of this control`,
          },
        ]);
        expect(writes()).toBe(0);
      });

      it('refuses a day in the future and never writes', async () => {
        const result = await supervision({
          control: 'CONTROL_3M',
          performedOn: addDays(new Date(`${TODAY}T00:00:00.000Z`), 1),
        });

        expect(result.status).toBe(400);
        expect(errorOf(result.body).details).toEqual([
          {
            field: 'answers.performedOn',
            message: 'performedOn cannot be in the future',
          },
        ]);
        expect(writes()).toBe(0);
      });

      it('refuses it to an adult, who is not offered it, and never writes', async () => {
        const result = await record(ADULT, {
          definitionId: 'supervision-control',
          answers: { control: 'CONTROL_3M', performedOn: three?.from },
        });

        expect(result.status).toBe(400);
        expect(errorOf(result.body).details).toEqual([
          {
            field: 'definitionId',
            message: 'supervision-control is not offered to this patient',
          },
        ]);
        expect(writes()).toBe(0);
      });
    });

    it('answers 409 PATIENT_PASSIVE for a passive patient and never writes', async () => {
      lock.status = 'PASSIVE';

      const result = await record(ADULT, {
        definitionId: 'general-control',
        answers: ANSWERS,
      });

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
      expect(prisma.healthControlRecord.create).not.toHaveBeenCalled();
    });

    it('lets every clinical role record', async () => {
      for (const role of ROLES) {
        const result = await record(
          ADULT,
          { definitionId: 'general-control', answers: ANSWERS },
          role,
        );
        expect(result.status).toBe(201);
      }
    });

    it('answers 401 without a session and never writes', async () => {
      const result = await record(
        ADULT,
        { definitionId: 'general-control', answers: ANSWERS },
        null,
      );

      expect(result.status).toBe(401);
      expect(writes()).toBe(0);
    });

    it('answers 404 for a real patient and never writes', async () => {
      const result = await record(REAL, {
        definitionId: 'general-control',
        answers: ANSWERS,
      });

      expect(result.status).toBe(404);
      expect(errorOf(result.body).code).toBe('PATIENT_NOT_FOUND');
      expect(writes()).toBe(0);
    });

    it('refuses a retired control', async () => {
      const result = await record(ADULT, {
        definitionId: 'practice-adult',
        answers: { smoker: true, physicalActivity: 'NONE' },
      });

      expect(result.status).toBe(400);
      expect(fields(result.body)).toEqual(['definitionId']);
      expect(writes()).toBe(0);
    });

    it('refuses an unknown control', async () => {
      const result = await record(ADULT, {
        definitionId: 'empa',
        answers: ANSWERS,
      });

      expect(result.status).toBe(400);
      expect(errorOf(result.body).code).toBe('VALIDATION_FAILED');
      expect(fields(result.body)).toEqual(['definitionId']);
      expect(writes()).toBe(0);
    });

    it('refuses a control the patient is not offered', async () => {
      const result = await record(ADULT, {
        definitionId: 'supervision-control',
        answers: { control: 'CONTROL_3M', performedOn: TODAY },
      });

      expect(result.status).toBe(400);
      expect(errorOf(result.body).details).toEqual([
        {
          field: 'definitionId',
          message: 'supervision-control is not offered to this patient',
        },
      ]);
      expect(writes()).toBe(0);
    });

    it('names every invalid answer and never writes', async () => {
      const result = await record(ADULT, {
        definitionId: 'general-control',
        answers: { performedBy: 'BOSS', extra: true },
      });

      expect(result.status).toBe(400);
      expect(fields(result.body)).toEqual([
        'answers.extra',
        'answers.performedBy',
        'answers.observations',
      ]);
      expect(writes()).toBe(0);
    });

    it('refuses a body without answers or with unexpected properties', async () => {
      for (const body of [
        { definitionId: 'general-control' },
        { definitionId: 'general-control', answers: [] },
        { definitionId: 'general-control', answers: ANSWERS, score: 0 },
        {
          definitionId: 'general-control',
          answers: ANSWERS,
          definitionVersion: 1,
        },
        { answers: ANSWERS },
      ]) {
        const result = await record(ADULT, body);
        expect(result.status).toBe(400);
        expect(errorOf(result.body).code).toBe('VALIDATION_FAILED');
      }
      expect(writes()).toBe(0);
    });

    it('links the record to an open encounter of the patient', async () => {
      encounterRows.mockImplementation(async () => [{ status: 'IN_PROGRESS' }]);

      const result = await record(ADULT, {
        definitionId: 'general-control',
        encounterId: ENCOUNTER,
        answers: ANSWERS,
      });

      expect(result.status).toBe(201);
      expect((result.body.data as { encounterId: string }).encounterId).toBe(
        ENCOUNTER,
      );
    });

    it('answers 409 for a completed encounter and never writes', async () => {
      encounterRows.mockImplementation(async () => [{ status: 'COMPLETED' }]);

      const result = await record(ADULT, {
        definitionId: 'general-control',
        encounterId: ENCOUNTER,
        answers: ANSWERS,
      });

      expect(result.status).toBe(409);
      expect(errorOf(result.body).code).toBe('ENCOUNTER_COMPLETED');
      expect(writes()).toBe(0);
    });

    it('answers 404 for an encounter of another patient and never writes', async () => {
      const result = await record(ADULT, {
        definitionId: 'general-control',
        encounterId: ENCOUNTER,
        answers: ANSWERS,
      });

      expect(result.status).toBe(404);
      expect(errorOf(result.body).code).toBe('ENCOUNTER_NOT_FOUND');
      expect(writes()).toBe(0);
    });

    it('refuses an encounter id that is not a UUID', async () => {
      const result = await record(ADULT, {
        definitionId: 'general-control',
        encounterId: 'e1',
        answers: ANSWERS,
      });

      expect(result.status).toBe(400);
      expect(fields(result.body)).toEqual(['encounterId']);
    });
  });

  describe('GET /patients/:id/health-controls', () => {
    it('lists the records newest first, paginated, with their derived score', async () => {
      const result = await get(`/patients/${ADULT}/health-controls?page=2`);

      expect(result.status).toBe(200);
      expect(prisma.healthControlRecord.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { patientId: ADULT },
          orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
          skip: 20,
          take: 20,
        }),
      );
      expect(result.body).toEqual({
        data: [
          {
            ...stored,
            title: 'Control de práctica: adulto',
            fields: PRACTICE_ADULT_CONTROL.fields,
            score: {
              label: 'Puntaje de práctica',
              value: 1,
              code: 'LOW',
              result: 'Riesgo bajo (práctica)',
            },
          },
        ],
        meta: { total: 21, page: 2, pageSize: 20 },
      });
    });

    it('answers 404 for a real patient', async () => {
      const result = await get(`/patients/${REAL}/health-controls`);

      expect(result.status).toBe(404);
      expect(errorOf(result.body).code).toBe('PATIENT_NOT_FOUND');
    });
  });
});
