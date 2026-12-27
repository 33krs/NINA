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
const MINE = '11111111-1111-4111-8111-111111111111';
const REAL = '22222222-2222-4222-8222-222222222222';
const MISSING = '33333333-3333-4333-8333-333333333333';

type Row = { id: string; patientId: string; status: string };

/**
 * The real application module and the real service over a database double.
 * The patient lookup honors `isSimulated`, so an appointment of a real
 * patient is only refused if the service asks for the simulated filter.
 */
describe('appointment cancellation over HTTP', () => {
  const rows: Row[] = [
    { id: MINE, patientId: SIMULATED_PATIENT, status: 'CONFIRMED' },
    { id: REAL, patientId: REAL_PATIENT, status: 'CONFIRMED' },
  ];
  const prisma = {
    appointment: {
      findUnique: jest.fn(
        async ({ where }: { where: { id: string } }) =>
          rows.find((row) => row.id === where.id) ?? null,
      ),
      update: jest.fn(
        async ({ where, data }: { where: { id: string }; data: object }) => ({
          ...rows.find((row) => row.id === where.id),
          ...data,
        }),
      ),
    },
    patient: {
      findUnique: jest.fn(
        async ({ where }: { where: { id: string; isSimulated?: boolean } }) =>
          where.id === SIMULATED_PATIENT && where.isSimulated === true
            ? { id: SIMULATED_PATIENT }
            : null,
      ),
    },
    // No appointment here has an encounter.
    encounter: { findFirst: jest.fn(async () => null) },
    $queryRaw: jest.fn(async () => []),
    $transaction: jest.fn(
      async (work: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
        work(prisma),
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
    prisma.appointment.update.mockClear();
  });

  afterAll(async () => app?.close());

  const cancel = async (id: string, role?: string) => {
    const response = await fetch(`${url}/appointments/${id}/cancel`, {
      method: 'PATCH',
      headers: {
        ...(role ? { cookie: `__Host-nina-access=${token(role)}` } : {}),
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      body: '{}',
    });
    return {
      status: response.status,
      body: (await response.json()) as { data?: unknown; error?: unknown },
    };
  };

  it('answers 401 without a session and never reaches the database', async () => {
    const result = await cancel(MINE);

    expect(result.status).toBe(401);
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });

  it.each(ROLES)('lets %s cancel an appointment', async (role) => {
    const result = await cancel(MINE, role);

    expect(result).toEqual({
      status: 200,
      body: {
        data: {
          id: MINE,
          patientId: SIMULATED_PATIENT,
          status: 'CANCELLED',
        },
      },
    });
  });

  it.each([
    ['a real patient', REAL],
    ['a missing appointment', MISSING],
  ])('answers the same 404 for %s', async (_, id) => {
    const result = await cancel(id, 'STUDENT');

    expect(result).toEqual({
      status: 404,
      body: {
        error: {
          statusCode: 404,
          code: 'APPOINTMENT_NOT_FOUND',
          message: 'Appointment not found',
        },
      },
    });
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });

  it('answers 403 without a JSON content type, even with no body', async () => {
    const response = await fetch(`${url}/appointments/${MINE}/cancel`, {
      method: 'PATCH',
      headers: {
        cookie: `__Host-nina-access=${token('ADMIN')}`,
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
      },
    });

    expect(response.status).toBe(403);
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });

  it('refuses an id that is not a UUID', async () => {
    const result = await cancel('not-a-uuid', 'ADMIN');

    expect(result.status).toBe(400);
    expect(prisma.appointment.update).not.toHaveBeenCalled();
  });
});
