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
const SIMULATED = '44444444-4444-4444-8444-444444444444';
const REAL = '55555555-5555-4555-8555-555555555555';

type PatientLookup = { where: { id: string; isSimulated?: boolean } };

/**
 * The real application module and the real service over an in-memory database
 * double: a patient lookup that includes the simulated filter finds only the
 * simulated patient.
 */
describe('patient appointments over HTTP', () => {
  const appointment = {
    id: 'a1',
    patientId: SIMULATED,
    professionalId: '00000000-0000-4000-8000-000000000001',
    startTime: '2030-01-01T10:00:00.000Z',
    endTime: '2030-01-01T10:30:00.000Z',
    status: 'CONFIRMED',
  };
  const prisma = {
    patient: {
      findUnique: jest.fn(async ({ where }: PatientLookup) =>
        where.id === SIMULATED && where.isSimulated === true
          ? { id: SIMULATED }
          : null,
      ),
    },
    appointment: {
      // The real client adds the count the service asked for with `include`.
      findMany: jest.fn<(query: unknown) => Promise<unknown[]>>(async () => [
        { ...appointment, _count: { encounters: 1 } },
      ]),
      count: jest.fn<(query: unknown) => Promise<number>>(async () => 41),
    },
    $transaction: jest.fn(async (operations: Promise<unknown>[]) =>
      Promise.all(operations),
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
    prisma.appointment.findMany.mockClear();
  });

  afterAll(async () => app?.close());

  const appointments = async (id: string, role?: string, query = '') => {
    const response = await fetch(`${url}/patients/${id}/appointments${query}`, {
      headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {},
    });
    return {
      status: response.status,
      body: (await response.json()) as {
        data?: unknown;
        meta?: unknown;
        error?: unknown;
      },
    };
  };

  it('answers 401 without a session and never reaches the database', async () => {
    const result = await appointments(SIMULATED);

    expect(result.status).toBe(401);
    expect(prisma.appointment.findMany).not.toHaveBeenCalled();
  });

  it.each(ROLES)(
    'lets %s read the appointments inside the envelope',
    async (role) => {
      const result = await appointments(SIMULATED, role);

      expect(result).toEqual({
        status: 200,
        body: {
          data: [{ ...appointment, hasEncounter: true }],
          meta: { total: 41, page: 1, pageSize: 20 },
        },
      });
      expect(prisma.appointment.findMany).toHaveBeenCalledWith({
        where: { patientId: SIMULATED },
        orderBy: [{ startTime: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: 20,
        include: { _count: { select: { encounters: true } } },
      });
    },
  );

  it('reads the requested page', async () => {
    const result = await appointments(SIMULATED, 'STUDENT', '?page=3');

    expect(result.body.meta).toEqual({ total: 41, page: 3, pageSize: 20 });
    expect(prisma.appointment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 40, take: 20 }),
    );
  });

  it.each(['0', '-1', '1.5', 'abc', '100001', '1e2', '0x10', '%2B5', '%205'])(
    'refuses page=%s with a field-level 400 and never reads',
    async (page) => {
      const result = await appointments(SIMULATED, 'ADMIN', `?page=${page}`);

      expect(result.status).toBe(400);
      expect(result.body.error).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
      });
      const { details } = result.body.error as {
        details: { field: string }[];
      };
      expect(details.every((detail) => detail.field === 'page')).toBe(true);
      expect(prisma.appointment.findMany).not.toHaveBeenCalled();
    },
  );

  it('refuses any other query parameter', async () => {
    const result = await appointments(SIMULATED, 'ADMIN', '?status=CONFIRMED');

    expect(result.status).toBe(400);
    expect(result.body.error).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(prisma.appointment.findMany).not.toHaveBeenCalled();
  });

  it.each(['a real', 'a missing'])(
    'answers the same 404 for %s patient',
    async (kind) => {
      const id =
        kind === 'a real' ? REAL : '66666666-6666-4666-8666-666666666666';
      const result = await appointments(id, 'STUDENT');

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
      expect(prisma.appointment.findMany).not.toHaveBeenCalled();
    },
  );

  it('refuses an id that is not a UUID', async () => {
    const result = await appointments('not-a-uuid', 'ADMIN');

    expect(result.status).toBe(400);
    expect(prisma.appointment.findMany).not.toHaveBeenCalled();
  });
});
