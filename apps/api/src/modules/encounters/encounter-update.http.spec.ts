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
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ROLES = ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const;
const token = (role: string) => `${role.toLowerCase()}.access.token`;
const OPEN = '11111111-1111-4111-8111-111111111111';
const DONE = '22222222-2222-4222-8222-222222222222';
const DIAGNOSED = '55555555-5555-4555-8555-555555555555';
const REAL = '33333333-3333-4333-8333-333333333333';
const MISSING = '44444444-4444-4444-8444-444444444444';

type Where = {
  id: string;
  status?: { not: string };
  patient?: { isSimulated: boolean };
};
type Row = {
  id: string;
  status: string;
  simulated: boolean;
  diagnoses: { code: string; isPrincipal: boolean }[];
};

/**
 * The real application module and the real service over a database double
 * that honors the filters in `where`: a write whose filter would exclude the
 * row matches nothing and raises Prisma's "record not found" error.
 */
describe('encounter update over HTTP', () => {
  const rows: Row[] = [
    { id: OPEN, status: 'IN_PROGRESS', simulated: true, diagnoses: [] },
    { id: DONE, status: 'COMPLETED', simulated: true, diagnoses: [] },
    { id: REAL, status: 'IN_PROGRESS', simulated: false, diagnoses: [] },
    // An open encounter that already has its diagnosis: it can be completed.
    {
      id: DIAGNOSED,
      status: 'IN_PROGRESS',
      simulated: true,
      diagnoses: [{ code: 'I10', isPrincipal: true }],
    },
  ];
  const matches = (row: Row, where: Where) =>
    row.id === where.id &&
    (where.status?.not === undefined || row.status !== where.status.not) &&
    (where.patient?.isSimulated === undefined ||
      row.simulated === where.patient.isSimulated);
  // What the patient row lock reads: the status of the simulated patient.
  const lock: { status: 'ACTIVE' | 'PASSIVE' } = { status: 'ACTIVE' };
  const prisma = {
    // The callback form runs against this same double.
    $transaction: async (
      work: (tx: unknown) => Promise<unknown>,
    ): Promise<unknown> => work(prisma),
    $queryRaw: jest.fn(async () => [{ status: lock.status }]),
    encounter: {
      findUnique: jest.fn(
        async ({ where }: { where: Where }) =>
          rows.find((row) => matches(row, where)) ?? null,
      ),
      update: jest.fn(
        async ({ where, data }: { where: Where; data: object }) => {
          const row = rows.find((candidate) => matches(candidate, where));
          if (!row)
            throw new Prisma.PrismaClientKnownRequestError('No record', {
              code: 'P2025',
              clientVersion: 'test',
            });
          return { id: row.id, ...data, diagnoses: row.diagnoses };
        },
      ),
    },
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
                      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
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
    lock.status = 'ACTIVE';
    prisma.encounter.update.mockClear();
    prisma.encounter.findUnique.mockClear();
  });

  afterAll(async () => app?.close());

  const patch = async (id: string, body: unknown, role?: string) => {
    const response = await fetch(`${url}/encounters/${id}`, {
      method: 'PATCH',
      headers: {
        ...(role ? { cookie: `__Host-nina-access=${token(role)}` } : {}),
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      body: (await response.json()) as { data?: unknown; error?: unknown },
    };
  };

  it('answers 401 without a session and never reaches the database', async () => {
    const result = await patch(OPEN, { soapPlan: 'Rest' });

    expect(result.status).toBe(401);
    expect(prisma.encounter.update).not.toHaveBeenCalled();
  });

  it.each(ROLES)('lets %s edit an open encounter', async (role) => {
    const result = await patch(
      OPEN,
      { status: 'IN_PROGRESS', soapPlan: 'Rest' },
      role,
    );

    expect(result).toEqual({
      status: 200,
      body: {
        data: {
          id: OPEN,
          status: 'IN_PROGRESS',
          soapPlan: 'Rest',
          diagnoses: [],
        },
      },
    });
  });

  it.each(ROLES)(
    'lets %s complete an encounter that has a diagnosis',
    async (role) => {
      const result = await patch(
        DIAGNOSED,
        { status: 'COMPLETED', soapPlan: 'Rest' },
        role,
      );

      expect(result).toEqual({
        status: 200,
        body: {
          data: {
            id: DIAGNOSED,
            status: 'COMPLETED',
            soapPlan: 'Rest',
            diagnoses: [
              {
                code: 'I10',
                name: 'Hipertensión esencial (primaria)',
                isPrincipal: true,
              },
            ],
          },
        },
      });
    },
  );

  it('refuses to complete an encounter that has no diagnosis, with the validation 400', async () => {
    const result = await patch(OPEN, { status: 'COMPLETED' }, 'STUDENT');

    expect(result).toEqual({
      status: 400,
      body: {
        error: {
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message:
            'diagnoses must have at least one entry to complete the encounter',
          details: [
            {
              field: 'diagnoses',
              message:
                'diagnoses must have at least one entry to complete the encounter',
            },
          ],
        },
      },
    });
  });

  it('still lets an encounter with no diagnosis move to any other status', async () => {
    for (const status of ['SCHEDULED', 'IN_PROGRESS', 'CANCELLED']) {
      const result = await patch(OPEN, { status }, 'STUDENT');

      expect(result.status).toBe(200);
    }
  });

  it('answers 409 ENCOUNTER_COMPLETED, not the 400, when a completed encounter is completed again', async () => {
    const result = await patch(DONE, { status: 'COMPLETED' }, 'ADMIN');

    expect(result.status).toBe(409);
    expect(result.body.error).toMatchObject({ code: 'ENCOUNTER_COMPLETED' });
  });

  it('answers the 400 before the 409 when the body itself sends an empty list with the completion, like any list that breaks the rules', async () => {
    for (const diagnoses of [[], [{ code: 'I10', isPrincipal: false }]]) {
      const result = await patch(
        DONE,
        { status: 'COMPLETED', diagnoses },
        'ADMIN',
      );

      expect(result.status).toBe(400);
      expect(result.body.error).toMatchObject({ code: 'VALIDATION_FAILED' });
    }
    expect(prisma.encounter.findUnique).not.toHaveBeenCalled();
  });

  it('answers 409 PATIENT_PASSIVE for a passive patient and writes nothing', async () => {
    lock.status = 'PASSIVE';

    const result = await patch(OPEN, { soapPlan: 'Rest' }, 'STUDENT');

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
    expect(prisma.encounter.update).not.toHaveBeenCalled();
  });

  it('refuses to edit a completed encounter, status included', async () => {
    const result = await patch(DONE, { status: 'IN_PROGRESS' }, 'ADMIN');

    expect(result).toEqual({
      status: 409,
      body: {
        error: {
          statusCode: 409,
          code: 'ENCOUNTER_COMPLETED',
          message: 'A completed encounter cannot be edited',
        },
      },
    });
  });

  it.each([
    ['a real patient', REAL],
    ['a missing encounter', MISSING],
  ])('answers the same 404 for %s', async (_, id) => {
    const result = await patch(id, { soapPlan: 'Rest' }, 'STUDENT');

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
  });

  it.each([
    { patientId: MISSING },
    { appointmentId: MISSING },
    { professionalId: 'x' },
    { date: '2026-01-01T00:00:00.000Z' },
    { status: 'DONE' },
    { status: null },
    { soapPlan: 5 },
  ])('refuses the body %j without writing', async (body) => {
    const result = await patch(OPEN, body, 'ADMIN');

    expect(result.status).toBe(400);
    expect(prisma.encounter.update).not.toHaveBeenCalled();
  });

  it('answers a field-level 400 for a NUL character in a SOAP field and never writes', async () => {
    const result = await patch(
      OPEN,
      { soapSubjective: `pain${String.fromCharCode(0)}` },
      'ADMIN',
    );

    expect(result.status).toBe(400);
    expect(result.body.error).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'soapSubjective must not contain a NUL character',
      details: [
        {
          field: 'soapSubjective',
          message: 'soapSubjective must not contain a NUL character',
        },
      ],
    });
    expect(prisma.encounter.update).not.toHaveBeenCalled();
  });

  it.each([
    ['the Origin header', { 'x-nina-csrf-protection': '1' }],
    ['the CSRF marker', { origin: ORIGIN }],
  ])('answers 403 without %s and never writes', async (_, headers) => {
    const response = await fetch(`${url}/encounters/${OPEN}`, {
      method: 'PATCH',
      headers: {
        cookie: `__Host-nina-access=${token('ADMIN')}`,
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ soapPlan: 'Rest' }),
    });

    expect(response.status).toBe(403);
    expect(prisma.encounter.update).not.toHaveBeenCalled();
  });

  it('refuses an id that is not a UUID', async () => {
    const result = await patch('not-a-uuid', { soapPlan: 'Rest' }, 'ADMIN');

    expect(result.status).toBe(400);
    expect(prisma.encounter.update).not.toHaveBeenCalled();
  });
});
