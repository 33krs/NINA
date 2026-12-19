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
const FONASA_PATIENT = '44444444-4444-4444-8444-444444444444';
const LEGACY_PATIENT = '55555555-5555-4555-8555-555555555555';

type Lookup = { where: { id: string; isSimulated?: boolean } };
type Body = { data?: Record<string, unknown>; error?: unknown };

/**
 * The previsión of a patient (docs/patient-insurance.md) through the real
 * application module and service over an in-memory database double.
 */
describe('patient health insurance over HTTP', () => {
  const stored: Record<string, Record<string, unknown>> = {
    [FONASA_PATIENT]: {
      id: FONASA_PATIENT,
      identificationType: 'RUN',
      status: 'ACTIVE',
      healthInsurance: 'FONASA',
      fonasaTier: 'B',
      isSimulated: true,
    },
    // Created before the previsión was recorded.
    [LEGACY_PATIENT]: {
      id: LEGACY_PATIENT,
      identificationType: 'RUN',
      status: 'ACTIVE',
      healthInsurance: null,
      fonasaTier: null,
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
  };

  describe('POST /patients', () => {
    it('stores a FONASA patient with its tier', async () => {
      const result = await create({
        ...patient,
        healthInsurance: 'FONASA',
        fonasaTier: 'B',
      });

      expect(result.status).toBe(201);
      expect(createdData()).toEqual({
        ...patient,
        identificationType: 'RUN',
        healthInsurance: 'FONASA',
        fonasaTier: 'B',
        dateOfBirth: new Date('2026-12-01'),
        isSimulated: true,
      });
      expect(result.body.data).toMatchObject({
        healthInsurance: 'FONASA',
        fonasaTier: 'B',
      });
    });

    it.each(['ISAPRE', 'CAPREDENA', 'DIPRECA', 'NONE'])(
      'stores a %s patient without a tier',
      async (healthInsurance) => {
        const result = await create({ ...patient, healthInsurance });

        expect(result.status).toBe(201);
        expect(createdData()).toMatchObject({ healthInsurance });
        // Undefined is not written by Prisma: no tier is stored.
        expect(
          (createdData() as Record<string, unknown>).fonasaTier,
        ).toBeUndefined();
      },
    );

    it('requires the previsión', async () => {
      const result = await create(patient);

      expect(result.status).toBe(400);
      expect(fields(result.body)).toEqual(['healthInsurance']);
      expect(prisma.patient.create).not.toHaveBeenCalled();
    });

    it('requires the tier for FONASA', async () => {
      const result = await create({ ...patient, healthInsurance: 'FONASA' });

      expect(result.status).toBe(400);
      expect(errorOf(result.body).details).toEqual([
        {
          field: 'fonasaTier',
          message: 'fonasaTier is required for a FONASA patient',
        },
      ]);
      expect(prisma.patient.create).not.toHaveBeenCalled();
    });

    it('refuses a tier for any other previsión', async () => {
      const result = await create({
        ...patient,
        healthInsurance: 'ISAPRE',
        fonasaTier: 'A',
      });

      expect(result.status).toBe(400);
      expect(errorOf(result.body).details).toEqual([
        {
          field: 'fonasaTier',
          message: 'fonasaTier must be absent for an ISAPRE patient',
        },
      ]);
      expect(prisma.patient.create).not.toHaveBeenCalled();
    });

    it.each([
      ['healthInsurance', { healthInsurance: 'PRAIS' }],
      ['healthInsurance', { healthInsurance: null }],
      ['fonasaTier', { healthInsurance: 'FONASA', fonasaTier: 'E' }],
      ['fonasaTier', { healthInsurance: 'FONASA', fonasaTier: null }],
      ['fonasaTier', { healthInsurance: 'FONASA', fonasaTier: 'b' }],
    ])('answers 400 for a malformed %s', async (field, insurance) => {
      const result = await create({ ...patient, ...insurance });

      expect(result.status).toBe(400);
      expect(fields(result.body)).toContain(field);
      expect(prisma.patient.create).not.toHaveBeenCalled();
    });
  });

  describe('PATCH /patients/:id', () => {
    it('changes the previsión and clears the tier when leaving FONASA', async () => {
      const result = await edit(FONASA_PATIENT, { healthInsurance: 'ISAPRE' });

      expect(result.status).toBe(200);
      expect(updatedData()).toEqual({
        healthInsurance: 'ISAPRE',
        fonasaTier: null,
      });
    });

    it('records the previsión of a patient created without one', async () => {
      const result = await edit(LEGACY_PATIENT, {
        healthInsurance: 'FONASA',
        fonasaTier: 'A',
      });

      expect(result.status).toBe(200);
      expect(updatedData()).toEqual({
        healthInsurance: 'FONASA',
        fonasaTier: 'A',
      });
    });

    it('requires the tier when the previsión becomes FONASA', async () => {
      const result = await edit(LEGACY_PATIENT, { healthInsurance: 'FONASA' });

      expect(result.status).toBe(400);
      expect(fields(result.body)).toEqual(['fonasaTier']);
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it('refuses a tier sent without the previsión', async () => {
      const result = await edit(FONASA_PATIENT, { fonasaTier: 'C' });

      expect(result.status).toBe(400);
      expect(errorOf(result.body).details).toEqual([
        {
          field: 'fonasaTier',
          message: 'fonasaTier must be sent together with healthInsurance',
        },
      ]);
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it.each([
      { healthInsurance: null },
      { healthInsurance: 'FONASA', fonasaTier: null },
    ])('never clears the previsión (%j)', async (body) => {
      const result = await edit(FONASA_PATIENT, body);

      expect(result.status).toBe(400);
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it('answers 409 PATIENT_PASSIVE for a passive patient', async () => {
      lockedStatus.value = 'PASSIVE';

      const result = await edit(FONASA_PATIENT, { healthInsurance: 'NONE' });

      expect(result.status).toBe(409);
      expect(errorOf(result.body).code).toBe('PATIENT_PASSIVE');
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });

    it('leaves the previsión alone when the edit does not mention it', async () => {
      const result = await edit(FONASA_PATIENT, { firstName: 'Augusta' });

      expect(result.status).toBe(200);
      expect(updatedData()).toEqual({ firstName: 'Augusta' });
    });
  });
});
