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
import { AppModule } from '../app.module';
import { PrismaService } from '../prisma/prisma.service';
import { BrowserRequestPolicy } from '../modules/auth/browser-request-policy';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const STUDENT_TOKEN = 'student.access.token';
const TERM_PATIENT = '44444444-4444-4444-8444-444444444444';
const LEGACY_PATIENT = '55555555-5555-4555-8555-555555555555';

type Lookup = { where: { id: string; isSimulated?: boolean } };
type Body = { data?: Record<string, unknown>; error?: unknown };

/**
 * The gestational age of a patient (docs/patient-gestational-age.md) through the real
 * application module and service over an in-memory database double.
 */
describe('patient gestational age over HTTP', () => {
  const stored: Record<string, Record<string, unknown>> = {
    [TERM_PATIENT]: {
      id: TERM_PATIENT,
      identificationType: 'RUN',
      status: 'ACTIVE',
      gestationalWeeksAtBirth: 32,
      gestationalDaysAtBirth: 4,
      isSimulated: true,
    },
    // Created before the gestational age was recorded.
    [LEGACY_PATIENT]: {
      id: LEGACY_PATIENT,
      identificationType: 'RUN',
      status: 'ACTIVE',
      gestationalWeeksAtBirth: null,
      gestationalDaysAtBirth: null,
      isSimulated: true,
    },
  };
  const lockedStatus = { value: 'ACTIVE' };
  const prisma = {
    // The row lock a write transaction takes first.
    $queryRaw: jest.fn(async () => [{ status: lockedStatus.value }]),
    $transaction: async (
      work: (tx: unknown) => Promise<unknown>,
    ): Promise<unknown> => work(prisma),
    patient: {
      findUnique: jest.fn(async ({ where }: Lookup) =>
        where.isSimulated === true ? (stored[where.id] ?? null) : null,
      ),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'new',
        ...data,
      })),
      update: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => ({ ...stored[where.id], ...data }),
      ),
    },
    family: { findUnique: jest.fn(async () => null) },
  };
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.withAccessBoundary(() => ({
          verifier: {
            verifySession: async (value: unknown) =>
              value === STUDENT_TOKEN
                ? {
                    sessionId: '0f8fad5b-d9cb-469f-a165-70867728950e',
                    account: {
                      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
                      username: 'student',
                      role: 'STUDENT',
                      authVersion: 0,
                    },
                  }
                : null,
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
    lockedStatus.value = 'ACTIVE';
  });

  afterAll(async () => app?.close());

  const write = async (
    method: 'POST' | 'PATCH',
    path: string,
    body: unknown,
  ) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        cookie: `__Host-nina-access=${STUDENT_TOKEN}`,
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const create = (body: unknown) => write('POST', '/patients', body);
  const edit = (id: string, body: unknown) =>
    write('PATCH', `/patients/${id}`, body);
  const errorOf = (body: Body) =>
    body.error as {
      code: string;
      message: string | string[];
      details?: { field: string; message: string }[];
    };
  const fields = (body: Body) => [
    ...new Set((errorOf(body).details ?? []).map((detail) => detail.field)),
  ];
  const createdData = () =>
    (prisma.patient.create.mock.calls[0]?.[0] as { data: unknown } | undefined)
      ?.data;
  const updatedData = () =>
    (prisma.patient.update.mock.calls[0]?.[0] as { data: unknown } | undefined)
      ?.data;
  const patient = {
    rut: '12.345.678-5',
    firstName: 'Ada',
    lastName: 'Lovelace',
    dateOfBirth: '2026-12-01',
    sex: 'FEMALE',
    healthInsurance: 'NONE',
  };

  describe('POST /patients', () => {
    it('stores the gestational age when given', async () => {
      const result = await create({
        ...patient,
        gestationalWeeksAtBirth: 32,
        gestationalDaysAtBirth: 4,
      });

      expect(result.status).toBe(201);
      expect(createdData()).toMatchObject({
        gestationalWeeksAtBirth: 32,
        gestationalDaysAtBirth: 4,
      });
      expect(result.body.data).toMatchObject({
        gestationalWeeksAtBirth: 32,
        gestationalDaysAtBirth: 4,
      });
    });

    it('does not require it', async () => {
      const result = await create(patient);

      expect(result.status).toBe(201);
      const data = createdData() as Record<string, unknown>;
      expect(data.gestationalWeeksAtBirth).toBeUndefined();
      expect(data.gestationalDaysAtBirth).toBeUndefined();
    });

    it.each([
      [22, 0],
      [44, 6],
      [40, 0],
    ])('accepts the bounds %i+%i', async (weeks, days) => {
      const result = await create({
        ...patient,
        gestationalWeeksAtBirth: weeks,
        gestationalDaysAtBirth: days,
      });

      expect(result.status).toBe(201);
    });

    it('refuses weeks without days', async () => {
      const result = await create({ ...patient, gestationalWeeksAtBirth: 32 });

      expect(result.status).toBe(400);
      expect(errorOf(result.body).details).toEqual([
        {
          field: 'gestationalDaysAtBirth',
          message:
            'gestationalDaysAtBirth must be sent together with gestationalWeeksAtBirth',
        },
      ]);
      expect(prisma.patient.create).not.toHaveBeenCalled();
    });

    it('refuses days without weeks', async () => {
      const result = await create({ ...patient, gestationalDaysAtBirth: 3 });

      expect(result.status).toBe(400);
      expect(fields(result.body)).toEqual(['gestationalWeeksAtBirth']);
      expect(prisma.patient.create).not.toHaveBeenCalled();
    });

    it.each([
      ['gestationalWeeksAtBirth', 21, 0],
      ['gestationalWeeksAtBirth', 45, 0],
      ['gestationalWeeksAtBirth', 32.5, 0],
      ['gestationalWeeksAtBirth', '32', 0],
      ['gestationalWeeksAtBirth', null, 0],
      ['gestationalDaysAtBirth', 32, 7],
      ['gestationalDaysAtBirth', 32, -1],
      ['gestationalDaysAtBirth', 32, 1.5],
      ['gestationalDaysAtBirth', 32, null],
    ])('answers 400 for a malformed %s', async (field, weeks, days) => {
      const result = await create({
        ...patient,
        gestationalWeeksAtBirth: weeks,
        gestationalDaysAtBirth: days,
      });

      expect(result.status).toBe(400);
      expect(fields(result.body)).toContain(field);
      expect(prisma.patient.create).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /patients/:id', () => {
    it('records the gestational age of a patient created without one', async () => {
      const result = await edit(LEGACY_PATIENT, {
        gestationalWeeksAtBirth: 29,
        gestationalDaysAtBirth: 0,
      });

      expect(result.status).toBe(200);
      expect(updatedData()).toEqual({
        gestationalWeeksAtBirth: 29,
        gestationalDaysAtBirth: 0,
      });
    });

    it('changes it', async () => {
      const result = await edit(TERM_PATIENT, {
        gestationalWeeksAtBirth: 33,
        gestationalDaysAtBirth: 1,
      });

      expect(result.status).toBe(200);
      expect(updatedData()).toEqual({
        gestationalWeeksAtBirth: 33,
        gestationalDaysAtBirth: 1,
      });
    });

    it.each([
      [{ gestationalWeeksAtBirth: 30 }, 'gestationalDaysAtBirth'],
      [{ gestationalDaysAtBirth: 2 }, 'gestationalWeeksAtBirth'],
    ])('refuses one half alone (%j)', async (body, field) => {
      const result = await edit(TERM_PATIENT, body);

      expect(result.status).toBe(400);
      expect(fields(result.body)).toEqual([field]);
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it.each([
      { gestationalWeeksAtBirth: null, gestationalDaysAtBirth: null },
      { gestationalWeeksAtBirth: 30, gestationalDaysAtBirth: null },
      { gestationalWeeksAtBirth: 50, gestationalDaysAtBirth: 0 },
    ])('never clears it nor accepts a bad value (%j)', async (body) => {
      const result = await edit(TERM_PATIENT, body);

      expect(result.status).toBe(400);
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it('answers 409 PATIENT_PASSIVE for a passive patient', async () => {
      lockedStatus.value = 'PASSIVE';

      const result = await edit(TERM_PATIENT, {
        gestationalWeeksAtBirth: 30,
        gestationalDaysAtBirth: 0,
      });

      expect(result.status).toBe(409);
      expect(errorOf(result.body).code).toBe('PATIENT_PASSIVE');
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it('leaves it alone when the edit does not mention it', async () => {
      const result = await edit(TERM_PATIENT, { firstName: 'Augusta' });

      expect(result.status).toBe(200);
      expect(updatedData()).toEqual({ firstName: 'Augusta' });
    });
  });
});
