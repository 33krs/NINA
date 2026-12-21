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
const WEIGHED_PATIENT = '44444444-4444-4444-8444-444444444444';
const LEGACY_PATIENT = '55555555-5555-4555-8555-555555555555';

type Lookup = { where: { id: string; isSimulated?: boolean } };
type Body = { data?: Record<string, unknown>; error?: unknown };

/**
 * The birth weight of a patient (docs/patient-birth-weight.md) through the real
 * application module and service over an in-memory database double.
 */
describe('patient birth weight over HTTP', () => {
  const stored: Record<string, Record<string, unknown>> = {
    [WEIGHED_PATIENT]: {
      id: WEIGHED_PATIENT,
      identificationType: 'RUN',
      status: 'ACTIVE',
      birthWeightGrams: 3250,
      isSimulated: true,
    },
    // Created before the birth weight was recorded.
    [LEGACY_PATIENT]: {
      id: LEGACY_PATIENT,
      identificationType: 'RUN',
      status: 'ACTIVE',
      birthWeightGrams: null,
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

  // The text is sent as it is, so a JSON literal that JSON.stringify never
  // produces (1e3, 3250.0) reaches the application as a client can write it.
  const send = async (method: 'POST' | 'PATCH', path: string, text: string) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        cookie: `__Host-nina-access=${STUDENT_TOKEN}`,
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      body: text,
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const write = (method: 'POST' | 'PATCH', path: string, body: unknown) =>
    send(method, path, JSON.stringify(body));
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
    it('stores the birth weight when given', async () => {
      const result = await create({ ...patient, birthWeightGrams: 2350 });

      expect(result.status).toBe(201);
      expect(createdData()).toMatchObject({ birthWeightGrams: 2350 });
      expect(result.body.data).toMatchObject({ birthWeightGrams: 2350 });
    });

    it('does not require it', async () => {
      const result = await create(patient);

      expect(result.status).toBe(201);
      expect(
        (createdData() as Record<string, unknown>).birthWeightGrams,
      ).toBeUndefined();
    });

    it('takes it together with the gestational age', async () => {
      const result = await create({
        ...patient,
        gestationalWeeksAtBirth: 32,
        gestationalDaysAtBirth: 4,
        birthWeightGrams: 1850,
      });

      expect(result.status).toBe(201);
      expect(createdData()).toMatchObject({
        gestationalWeeksAtBirth: 32,
        gestationalDaysAtBirth: 4,
        birthWeightGrams: 1850,
      });
    });

    it.each([200, 7000, 3250])('accepts %i g', async (grams) => {
      const result = await create({ ...patient, birthWeightGrams: grams });

      expect(result.status).toBe(201);
    });

    it.each([199, 7001, 0, -3250, 3250.5, '3250', null])(
      'answers 400 for a malformed birth weight (%j)',
      async (grams) => {
        const result = await create({ ...patient, birthWeightGrams: grams });

        expect(result.status).toBe(400);
        expect(fields(result.body)).toEqual(['birthWeightGrams']);
        expect(prisma.patient.create).not.toHaveBeenCalled();
      },
    );
  });

  describe('PATCH /patients/:id', () => {
    it('records the birth weight of a patient created without one', async () => {
      const result = await edit(LEGACY_PATIENT, { birthWeightGrams: 2100 });

      expect(result.status).toBe(200);
      expect(updatedData()).toEqual({ birthWeightGrams: 2100 });
    });

    it('changes it', async () => {
      const result = await edit(WEIGHED_PATIENT, { birthWeightGrams: 3400 });

      expect(result.status).toBe(200);
      expect(updatedData()).toEqual({ birthWeightGrams: 3400 });
    });

    it.each([null, 199, 7001, 3250.5, '3250'])(
      'never clears it nor accepts a bad value (%j)',
      async (grams) => {
        const result = await edit(WEIGHED_PATIENT, { birthWeightGrams: grams });

        expect(result.status).toBe(400);
        expect(fields(result.body)).toEqual(['birthWeightGrams']);
        expect(prisma.patient.update).not.toHaveBeenCalled();
      },
    );

    it('answers 409 PATIENT_PASSIVE for a passive patient', async () => {
      lockedStatus.value = 'PASSIVE';

      const result = await edit(WEIGHED_PATIENT, { birthWeightGrams: 3000 });

      expect(result.status).toBe(409);
      expect(errorOf(result.body).code).toBe('PATIENT_PASSIVE');
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it('leaves it alone when the edit does not mention it', async () => {
      const result = await edit(WEIGHED_PATIENT, { firstName: 'Augusta' });

      expect(result.status).toBe(200);
      expect(updatedData()).toEqual({ firstName: 'Augusta' });
    });
  });

  // What a client can really write: raw JSON literals, not JS values.
  describe('as written on the wire', () => {
    const person =
      '"rut":"12.345.678-5","firstName":"Ada","lastName":"Lovelace","dateOfBirth":"2026-12-01","sex":"FEMALE","healthInsurance":"NONE"';

    it.each([
      ['3250.0', 3250],
      ['1e3', 1000],
      ['1E3', 1000],
      ['3.25e3', 3250],
    ])('stores %s as %i g on POST and PATCH', async (literal, grams) => {
      const created = await send(
        'POST',
        '/patients',
        `{${person},"birthWeightGrams":${literal}}`,
      );
      const edited = await send(
        'PATCH',
        `/patients/${WEIGHED_PATIENT}`,
        `{"birthWeightGrams":${literal}}`,
      );

      expect([created.status, edited.status]).toEqual([201, 200]);
      expect(createdData()).toMatchObject({ birthWeightGrams: grams });
      expect(updatedData()).toMatchObject({ birthWeightGrams: grams });
    });

    it.each([
      '-0',
      '7000.5',
      '199.5',
      '1e-1',
      '1e5',
      '1e20',
      '2147483648',
      '99999999999999999999999',
      '""',
      '" "',
      '[3250]',
      '[]',
      '{}',
      '{"a":3250}',
      'true',
      'false',
    ])('refuses %s on POST and PATCH without writing', async (literal) => {
      const created = await send(
        'POST',
        '/patients',
        `{${person},"birthWeightGrams":${literal}}`,
      );
      const edited = await send(
        'PATCH',
        `/patients/${WEIGHED_PATIENT}`,
        `{"birthWeightGrams":${literal}}`,
      );

      for (const answer of [created, edited]) {
        expect(answer.status).toBe(400);
        expect(errorOf(answer.body).code).toBe('VALIDATION_FAILED');
        expect(fields(answer.body)).toEqual(['birthWeightGrams']);
      }
      expect(prisma.patient.create).not.toHaveBeenCalled();
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it('refuses a valid weight next to half a gestational age, and writes nothing', async () => {
      const created = await send(
        'POST',
        '/patients',
        `{${person},"birthWeightGrams":2000,"gestationalWeeksAtBirth":30}`,
      );
      const edited = await send(
        'PATCH',
        `/patients/${WEIGHED_PATIENT}`,
        '{"birthWeightGrams":2000,"gestationalDaysAtBirth":2}',
      );

      expect([created.status, edited.status]).toEqual([400, 400]);
      expect(prisma.patient.create).not.toHaveBeenCalled();
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it.each(['"foo":1', '"sex":"X"'])(
      'refuses a valid weight next to %s, and writes nothing',
      async (other) => {
        const edited = await send(
          'PATCH',
          `/patients/${WEIGHED_PATIENT}`,
          `{"birthWeightGrams":2000,${other}}`,
        );

        expect(edited.status).toBe(400);
        expect(prisma.patient.update).not.toHaveBeenCalled();
      },
    );

    it.each(['birthweightgrams', 'birth_weight_grams', 'birthWeightKg'])(
      'refuses the unknown key %s',
      async (key) => {
        const edited = await send(
          'PATCH',
          `/patients/${WEIGHED_PATIENT}`,
          `{"${key}":3200}`,
        );

        expect(edited.status).toBe(400);
        expect(prisma.patient.update).not.toHaveBeenCalled();
      },
    );
  });
});
