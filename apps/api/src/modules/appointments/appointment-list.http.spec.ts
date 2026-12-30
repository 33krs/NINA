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
const SIMULATED_PATIENT = '44444444-4444-4444-8444-444444444444';
const REAL_PATIENT = '55555555-5555-4555-8555-555555555555';
const PATIENT = { id: SIMULATED_PATIENT, firstName: 'Ada', lastName: 'Soto' };
const FROM = '2030-01-01T00:00:00Z';
const TO = '2030-01-08T00:00:00Z';

type AppointmentQuery = {
  where: {
    professionalId: string;
    startTime: { lt: Date };
    endTime: { gt: Date };
  };
};
type PatientQuery = { where: { id: { in: string[] }; isSimulated?: boolean } };

/**
 * The real application module and the real service over a database double.
 * The patient lookup honors `isSimulated`, so an appointment of a real patient
 * stays out only if the service asks for the simulated filter.
 */
describe('appointment calendar over HTTP', () => {
  const mine = {
    id: 'a1',
    patientId: SIMULATED_PATIENT,
    professionalId: '00000000-0000-4000-8000-000000000001',
    status: 'CONFIRMED',
  };
  const real = { ...mine, id: 'a2', patientId: REAL_PATIENT };
  const prisma = {
    appointment: {
      findMany: jest.fn<(query: AppointmentQuery) => Promise<unknown[]>>(
        async () => [mine, real],
      ),
    },
    patient: {
      findMany: jest.fn(async ({ where }: PatientQuery) =>
        where.isSimulated === true && where.id.in.includes(SIMULATED_PATIENT)
          ? [PATIENT]
          : [],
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
    prisma.appointment.findMany.mockClear();
  });

  afterAll(async () => app?.close());

  const calendar = async (query: string, role?: string) => {
    const response = await fetch(`${url}/appointments${query}`, {
      headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {},
    });
    return {
      status: response.status,
      body: (await response.json()) as {
        data?: unknown;
        meta?: unknown;
        error?: { code?: string; details?: { field: string }[] };
      },
    };
  };
  const window = `professionalId=00000000-0000-4000-8000-000000000001&from=${FROM}&to=${TO}`;

  it('answers 401 without a session and never reaches the database', async () => {
    const result = await calendar(`?${window}`);

    expect(result.status).toBe(401);
    expect(prisma.appointment.findMany).not.toHaveBeenCalled();
  });

  it.each(ROLES)(
    'lets %s read the calendar without real-patient appointments',
    async (role) => {
      const result = await calendar(`?${window}`, role);

      expect(result).toEqual({
        status: 200,
        body: { data: [{ ...mine, patient: PATIENT }] },
      });
      const { where } = prisma.appointment.findMany.mock.calls[0][0];
      expect(where).toEqual({
        professionalId: '00000000-0000-4000-8000-000000000001',
        startTime: { lt: new Date(TO) },
        endTime: { gt: new Date(FROM) },
      });
    },
  );

  it('reads every professional when none is named', async () => {
    const result = await calendar(`?from=${FROM}&to=${TO}`, 'STUDENT');

    expect(result.status).toBe(200);
    const { where } = prisma.appointment.findMany.mock.calls[0][0];
    expect(where.professionalId).toBeUndefined();
  });

  it.each([
    ['professionalId', `professionalId=&from=${FROM}&to=${TO}`],
    ['professionalId', `professionalId=%20&from=${FROM}&to=${TO}`],
    ['from', `professionalId=00000000-0000-4000-8000-000000000001&to=${TO}`],
    ['to', `professionalId=00000000-0000-4000-8000-000000000001&from=${FROM}`],
    [
      'from',
      `professionalId=00000000-0000-4000-8000-000000000001&from=2030-01-01&to=${TO}`,
    ],
    [
      'to',
      `professionalId=00000000-0000-4000-8000-000000000001&from=${FROM}&to=soon`,
    ],
  ])('refuses a missing or malformed %s (%s)', async (field, query) => {
    const result = await calendar(`?${query}`, 'ADMIN');

    expect(result.status).toBe(400);
    expect(result.body.error?.code).toBe('VALIDATION_FAILED');
    expect(result.body.error?.details?.map((detail) => detail.field)).toContain(
      field,
    );
    expect(prisma.appointment.findMany).not.toHaveBeenCalled();
  });

  it.each(['status=CANCELLED', 'patientId=x', 'page=2'])(
    'refuses the unknown query parameter %s',
    async (extra) => {
      const result = await calendar(`?${window}&${extra}`, 'ADMIN');

      expect(result.status).toBe(400);
      expect(prisma.appointment.findMany).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'to before from',
      `professionalId=00000000-0000-4000-8000-000000000001&from=${TO}&to=${FROM}`,
    ],
    [
      'more than 31 days',
      'professionalId=00000000-0000-4000-8000-000000000001&from=2030-01-01T00:00:00Z&to=2030-02-01T00:00:01Z',
    ],
  ])('refuses a range with %s', async (_, query) => {
    const result = await calendar(`?${query}`, 'ADMIN');

    expect(result.status).toBe(400);
    expect(result.body.error?.code).toBe('INVALID_APPOINTMENT_RANGE');
    expect(prisma.appointment.findMany).not.toHaveBeenCalled();
  });

  it('answers 400 INVALID_APPOINTMENT_RANGE when the window holds more than 1000 appointments', async () => {
    prisma.appointment.findMany.mockResolvedValueOnce(
      Array.from({ length: 1001 }, (_, index) => ({
        id: `a${index}`,
        patientId: SIMULATED_PATIENT,
      })),
    );

    const result = await calendar(`?${window}`, 'ADMIN');

    expect(result.status).toBe(400);
    expect(result.body).toEqual({
      error: {
        statusCode: 400,
        code: 'INVALID_APPOINTMENT_RANGE',
        message: 'The range holds more than 1000 appointments; shorten it',
      },
    });
  });

  it('accepts exactly 31 days', async () => {
    const result = await calendar(
      '?professionalId=00000000-0000-4000-8000-000000000001&from=2030-01-01T00:00:00Z&to=2030-02-01T00:00:00Z',
      'ADMIN',
    );

    expect(result.status).toBe(200);
  });
});
