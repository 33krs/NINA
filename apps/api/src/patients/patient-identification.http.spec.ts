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
import { Prisma } from '@prisma/client';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../app.module';
import { PrismaService } from '../prisma/prisma.service';
import { BrowserRequestPolicy } from '../modules/auth/browser-request-policy';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const token = (role: string) => `${role.toLowerCase()}.access.token`;
const MOTHER = '11111111-1111-4111-8111-111111111111';
const REAL_MOTHER = '22222222-2222-4222-8222-222222222222';
const RUN_PATIENT = '44444444-4444-4444-8444-444444444444';
const NEWBORN = '66666666-6666-4666-8666-666666666666';

type Lookup = { where: { id: string; isSimulated?: boolean } };
type Body = { data?: Record<string, unknown>; error?: unknown };

const documentTaken = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: {
      modelName: 'Patient',
      target: ['foreignDocumentCountry', 'foreignDocumentNumber'],
    },
  });

/**
 * The real application module and the real service over an in-memory database
 * double: a lookup with the simulated filter finds the simulated mother, the
 * RUN patient and the newborn; the real mother behaves as absent.
 */
describe('patient identification and sex over HTTP', () => {
  const stored: Record<string, Record<string, unknown>> = {
    [MOTHER]: { id: MOTHER, identificationType: 'RUN', isSimulated: true },
    [RUN_PATIENT]: {
      id: RUN_PATIENT,
      identificationType: 'RUN',
      isSimulated: true,
    },
    [NEWBORN]: {
      id: NEWBORN,
      identificationType: 'NEWBORN_NO_RUN',
      isSimulated: true,
    },
  };
  const prisma = {
    // The row lock a write transaction takes first: an active patient.
    $queryRaw: jest.fn(async () => [{ status: 'ACTIVE' }]),
    // The callback form runs against this same double.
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
              value === token('STUDENT')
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

  beforeEach(() => jest.clearAllMocks());

  afterAll(async () => app?.close());

  const write = async (
    method: 'POST' | 'PATCH',
    path: string,
    body: unknown,
  ) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        cookie: `__Host-nina-access=${token('STUDENT')}`,
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Body };
  };
  const create = (body: unknown) => write('POST', '/patients', body);
  const errorOf = (body: Body) =>
    body.error as {
      code: string;
      details?: { field: string; message: string }[];
    };
  const fields = (body: Body) => [
    ...new Set((errorOf(body).details ?? []).map((detail) => detail.field)),
  ];
  const created = () =>
    (prisma.patient.create.mock.calls[0]?.[0] as { data: unknown } | undefined)
      ?.data;
  const names = {
    firstName: 'Ada',
    lastName: 'Lovelace',
    dateOfBirth: '2026-12-01',
    sex: 'FEMALE',
    healthInsurance: 'NONE',
  };

  describe('POST /patients', () => {
    it('creates a RUN patient when no type is given, as before', async () => {
      const result = await create({ ...names, rut: '12.345.678-5' });

      expect(result.status).toBe(201);
      expect(created()).toEqual({
        ...names,
        rut: '12.345.678-5',
        identificationType: 'RUN',
        dateOfBirth: new Date('2026-12-01'),
        isSimulated: true,
      });
    });

    it.each([
      [
        'foreignDocumentNumber',
        {
          identificationType: 'FOREIGN_NO_RUN',
          foreignDocumentNumber: null,
          foreignDocumentCountry: 'PE',
        },
      ],
      [
        'foreignDocumentCountry',
        {
          identificationType: 'FOREIGN_NO_RUN',
          foreignDocumentNumber: 'A1',
          foreignDocumentCountry: null,
        },
      ],
      [
        'foreignDocumentNumber',
        { rut: '12.345.678-5', foreignDocumentNumber: null },
      ],
      ['motherId', { identificationType: 'NEWBORN_NO_RUN', motherId: null }],
      ['identificationType', { identificationType: null, rut: '12.345.678-5' }],
    ])(
      'answers 400, never 500, when %s is null',
      async (field, identification) => {
        const result = await create({ ...names, ...identification });

        expect(result.status).toBe(400);
        expect(errorOf(result.body).code).toBe('VALIDATION_FAILED');
        expect(fields(result.body)).toContain(field);
        expect(created()).toBeUndefined();
      },
    );

    it('requires the RUT of a RUN patient', async () => {
      const result = await create({ ...names, identificationType: 'RUN' });

      expect(result.status).toBe(400);
      expect(errorOf(result.body).code).toBe('VALIDATION_FAILED');
      expect(fields(result.body)).toEqual(['rut']);
      expect(created()).toBeUndefined();
    });

    it('creates a newborn without RUN linked to a simulated mother', async () => {
      const result = await create({
        ...names,
        identificationType: 'NEWBORN_NO_RUN',
        motherId: MOTHER,
      });

      expect(result.status).toBe(201);
      expect(created()).toEqual({
        ...names,
        identificationType: 'NEWBORN_NO_RUN',
        motherId: MOTHER,
        dateOfBirth: new Date('2026-12-01'),
        isSimulated: true,
      });
    });

    it('refuses a newborn without a mother, or with a RUT or a foreign document', async () => {
      const result = await create({
        ...names,
        identificationType: 'NEWBORN_NO_RUN',
        rut: '12.345.678-5',
        foreignDocumentNumber: 'X1',
      });

      expect(result.status).toBe(400);
      expect(fields(result.body)).toEqual([
        'rut',
        'motherId',
        'foreignDocumentNumber',
      ]);
      expect(created()).toBeUndefined();
    });

    it('refuses a mother that is real or missing', async () => {
      for (const motherId of [
        REAL_MOTHER,
        '99999999-9999-4999-8999-999999999999',
      ]) {
        const result = await create({
          ...names,
          identificationType: 'NEWBORN_NO_RUN',
          motherId,
        });
        expect(result.status).toBe(400);
        expect(errorOf(result.body).code).toBe('INVALID_MOTHER_REFERENCE');
      }
      expect(created()).toBeUndefined();
    });

    it('creates a foreigner without RUN with a trimmed document and its country', async () => {
      const result = await create({
        ...names,
        identificationType: 'FOREIGN_NO_RUN',
        foreignDocumentNumber: '  AB123456  ',
        foreignDocumentCountry: 'PE',
      });

      expect(result.status).toBe(201);
      expect(created()).toEqual({
        ...names,
        identificationType: 'FOREIGN_NO_RUN',
        foreignDocumentNumber: 'AB123456',
        foreignDocumentCountry: 'PE',
        dateOfBirth: new Date('2026-12-01'),
        isSimulated: true,
      });
    });

    it('refuses a foreigner without both document fields, or with a mother', async () => {
      const result = await create({
        ...names,
        identificationType: 'FOREIGN_NO_RUN',
        foreignDocumentNumber: 'AB1',
        motherId: MOTHER,
      });

      expect(result.status).toBe(400);
      expect(fields(result.body)).toEqual([
        'motherId',
        'foreignDocumentCountry',
      ]);
    });

    it('refuses a country that is not two capital letters and a document over 30 characters', async () => {
      for (const body of [
        { foreignDocumentNumber: 'AB1', foreignDocumentCountry: 'pe' },
        { foreignDocumentNumber: 'AB1', foreignDocumentCountry: 'PER' },
        { foreignDocumentNumber: 'x'.repeat(31), foreignDocumentCountry: 'PE' },
        { foreignDocumentNumber: '   ', foreignDocumentCountry: 'PE' },
      ]) {
        const result = await create({
          ...names,
          identificationType: 'FOREIGN_NO_RUN',
          ...body,
        });
        expect(result.status).toBe(400);
        expect(errorOf(result.body).code).toBe('VALIDATION_FAILED');
      }
      expect(created()).toBeUndefined();
    });

    it('answers 409 for a foreign document already registered', async () => {
      prisma.patient.create.mockRejectedValueOnce(documentTaken());

      const result = await create({
        ...names,
        identificationType: 'FOREIGN_NO_RUN',
        foreignDocumentNumber: 'AB123456',
        foreignDocumentCountry: 'PE',
      });

      expect(result).toEqual({
        status: 409,
        body: {
          error: {
            statusCode: 409,
            code: 'PATIENT_DOCUMENT_TAKEN',
            message: 'A patient with that foreign document already exists',
          },
        },
      });
    });

    it('requires a known sex', async () => {
      const withoutSex: Record<string, unknown> = { ...names };
      delete withoutSex.sex;
      for (const body of [
        withoutSex,
        { ...names, sex: 'OTHER' },
        { ...names, sex: null },
      ]) {
        const result = await create({ ...body, rut: '12.345.678-5' });
        expect(result.status).toBe(400);
        expect(fields(result.body)).toEqual(['sex']);
      }
      for (const sex of ['FEMALE', 'MALE', 'INDETERMINATE']) {
        const result = await create({ ...names, sex, rut: '12.345.678-5' });
        expect(result.status).toBe(201);
      }
    });

    it('refuses an unknown identification type', async () => {
      const result = await create({
        ...names,
        identificationType: 'PASSPORT',
        rut: '12.345.678-5',
      });

      expect(result.status).toBe(400);
      expect(fields(result.body)).toEqual(['identificationType']);
    });
  });

  describe('PATCH /patients/:id', () => {
    const updated = () =>
      (
        prisma.patient.update.mock.calls[0]?.[0] as
          { data: unknown } | undefined
      )?.data;

    it('turns a patient without RUN into a RUN patient when a RUT is assigned', async () => {
      const result = await write('PATCH', `/patients/${NEWBORN}`, {
        rut: '23.456.789-6',
      });

      expect(result.status).toBe(200);
      expect(updated()).toEqual({
        rut: '23.456.789-6',
        identificationType: 'RUN',
        motherId: null,
        motherName: null,
        motherRut: null,
        foreignDocumentNumber: null,
        foreignDocumentCountry: null,
      });
    });

    it('keeps the type of a RUN patient whose RUT changes', async () => {
      await write('PATCH', `/patients/${RUN_PATIENT}`, { rut: '23.456.789-6' });

      expect(updated()).toEqual({ rut: '23.456.789-6' });
    });

    it('sets the sex, and never clears it nor the RUT', async () => {
      await write('PATCH', `/patients/${RUN_PATIENT}`, { sex: 'MALE' });
      expect(updated()).toEqual({ sex: 'MALE' });

      for (const body of [{ sex: null }, { rut: null }, { sex: 'OTHER' }]) {
        const result = await write('PATCH', `/patients/${RUN_PATIENT}`, body);
        expect(result.status).toBe(400);
        expect(errorOf(result.body).code).toBe('VALIDATION_FAILED');
      }
    });

    it('refuses to change the identification type or its fields directly', async () => {
      for (const body of [
        { identificationType: 'FOREIGN_NO_RUN' },
        { motherId: MOTHER },
        { foreignDocumentNumber: 'AB1' },
      ]) {
        const result = await write('PATCH', `/patients/${RUN_PATIENT}`, body);
        expect(result.status).toBe(400);
      }
      expect(prisma.patient.update).not.toHaveBeenCalled();
    });
  });
});
