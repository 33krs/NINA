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
const OPEN = '11111111-1111-4111-8111-111111111111';
const CANCELLED = '22222222-2222-4222-8222-222222222222';
const RECORDED = '33333333-3333-4333-8333-333333333333';
const REAL = '55555555-5555-4555-8555-555555555555';

/**
 * The real application module and the real service over an in-memory database
 * double: one appointment, one encounter, and none on a cancelled appointment.
 */
describe('creating an encounter over HTTP', () => {
  const appointments: Record<string, object> = {
    [OPEN]: { id: OPEN, patientId: SIMULATED, status: 'CONFIRMED' },
    [CANCELLED]: { id: CANCELLED, patientId: SIMULATED, status: 'CANCELLED' },
    [RECORDED]: { id: RECORDED, patientId: SIMULATED, status: 'PENDING' },
    [REAL]: { id: REAL, patientId: 'real-patient', status: 'CANCELLED' },
  };
  // What the patient row lock reads: the status of the simulated patient.
  const lock: { status: 'ACTIVE' | 'PASSIVE' } = { status: 'ACTIVE' };
  const prisma = {
    // The callback form runs against this same double.
    $transaction: async (
      work: (tx: unknown) => Promise<unknown>,
    ): Promise<unknown> => work(prisma),
    $queryRaw: jest.fn(async () => [{ status: lock.status, isActive: true }]),
    appointment: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({
        professionalId: 'professional-1',
        startTime: new Date('2030-01-01T10:00:00.000Z'),
        ...appointments[where.id],
      })),
    },
    patient: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === SIMULATED ? { id: SIMULATED } : null,
      ),
    },
    encounter: {
      findFirst: jest.fn(
        async ({ where }: { where: { appointmentId: string } }) =>
          where.appointmentId === RECORDED ? { id: 'encounter-1' } : null,
      ),
      // The real database also answers the relation asked with `include`.
      create: jest.fn(async (query: { data: object }) => ({
        id: 'new',
        ...query.data,
        diagnoses: [],
      })),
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
    prisma.encounter.create.mockClear();
  });

  afterAll(async () => app?.close());

  const create = async (appointmentId: string, role = 'STUDENT') => {
    const response = await fetch(`${url}/encounters`, {
      method: 'POST',
      headers: {
        cookie: `__Host-nina-access=${token(role)}`,
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ appointmentId, status: 'IN_PROGRESS' }),
    });
    return {
      status: response.status,
      body: (await response.json()) as {
        data?: Record<string, unknown>;
        error?: Record<string, unknown>;
      },
    };
  };

  it.each(ROLES)(
    'answers 409 PATIENT_PASSIVE to %s for a passive patient and creates nothing',
    async (role) => {
      lock.status = 'PASSIVE';

      expect(await create(OPEN, role)).toEqual({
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
      expect(prisma.encounter.create).not.toHaveBeenCalled();
    },
  );

  it.each(ROLES)(
    'answers 409 APPOINTMENT_CANCELLED to %s on a cancelled appointment',
    async (role) => {
      expect(await create(CANCELLED, role)).toEqual({
        status: 409,
        body: {
          error: {
            statusCode: 409,
            code: 'APPOINTMENT_CANCELLED',
            message: 'A cancelled appointment cannot have an encounter',
          },
        },
      });
      expect(prisma.encounter.create).not.toHaveBeenCalled();
    },
  );

  it.each(ROLES)(
    'answers 409 ENCOUNTER_ALREADY_RECORDED to %s on an appointment with an encounter',
    async (role) => {
      expect(await create(RECORDED, role)).toEqual({
        status: 409,
        body: {
          error: {
            statusCode: 409,
            code: 'ENCOUNTER_ALREADY_RECORDED',
            message: 'That appointment already has an encounter',
          },
        },
      });
      expect(prisma.encounter.create).not.toHaveBeenCalled();
    },
  );

  it('still creates an encounter on an appointment without one', async () => {
    const result = await create(OPEN);

    expect(result.status).toBe(201);
    expect(result.body.data).toMatchObject({
      appointmentId: OPEN,
      patientId: SIMULATED,
      status: 'IN_PROGRESS',
    });
    expect(prisma.encounter.create).toHaveBeenCalledTimes(1);
  });

  it('keeps the appointment of a real patient as 404, whatever its state', async () => {
    const result = await create(REAL);

    expect(result.status).toBe(404);
    expect(result.body.error?.code).toBe('APPOINTMENT_NOT_FOUND');
  });
});
