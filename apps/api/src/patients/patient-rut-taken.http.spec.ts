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
const ROLES = ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const;
const token = (role: string) => `${role.toLowerCase()}.access.token`;
const PATIENT = '44444444-4444-4444-8444-444444444444';

const violation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { modelName: 'Patient', target: ['rut'] },
  });

/**
 * The real application module and the real services over an in-memory database
 * double whose writes fail the way PostgreSQL reports a repeated RUT.
 */
describe('a repeated patient RUT over HTTP', () => {
  const prisma = {
    // The row lock a write transaction takes first: an active patient.
    $queryRaw: jest.fn(async () => [{ status: 'ACTIVE' }]),
    // The callback form runs against this same double.
    $transaction: async (
      work: (tx: unknown) => Promise<unknown>,
    ): Promise<unknown> => work(prisma),
    patient: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === PATIENT ? { id: PATIENT, isSimulated: true } : null,
      ),
      create: jest.fn<(query: unknown) => Promise<unknown>>(),
      update: jest.fn<(query: unknown) => Promise<unknown>>(),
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
    prisma.patient.create.mockReset();
    prisma.patient.update.mockReset();
  });

  afterAll(async () => app?.close());

  const write = async (
    method: 'POST' | 'PATCH',
    path: string,
    body: unknown,
    role = 'STUDENT',
  ) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        cookie: `__Host-nina-access=${token(role)}`,
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const patient = {
    rut: '12.345.678-9',
    firstName: 'Ada',
    lastName: 'Lovelace',
    dateOfBirth: '1990-01-01',
    sex: 'FEMALE' as const,
    healthInsurance: 'NONE' as const,
  };
  const taken = {
    status: 409,
    body: {
      error: {
        statusCode: 409,
        code: 'PATIENT_RUT_TAKEN',
        message: 'A patient with that RUT already exists',
      },
    },
  };

  it.each(ROLES)(
    'answers 409 to %s creating a patient with a taken RUT',
    async (role) => {
      prisma.patient.create.mockRejectedValue(violation());

      expect(await write('POST', '/patients', patient, role)).toEqual(taken);
    },
  );

  it('answers 409 when an update moves a patient onto a taken RUT', async () => {
    prisma.patient.update.mockRejectedValue(violation());

    expect(
      await write('PATCH', `/patients/${PATIENT}`, { rut: '98.765.432-1' }),
    ).toEqual(taken);
  });

  it('still answers 500 to a failure that is not a repeated RUT', async () => {
    prisma.patient.create.mockRejectedValue(new Error('connection lost'));

    expect(await write('POST', '/patients', patient)).toEqual({
      status: 500,
      body: {
        error: {
          statusCode: 500,
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Internal server error',
        },
      },
    });
  });

  it('still creates a patient whose RUT is free', async () => {
    prisma.patient.create.mockResolvedValue({ id: 'new', ...patient });

    const result = await write('POST', '/patients', patient);

    expect(result.status).toBe(201);
    expect(result.body).toEqual({ data: { id: 'new', ...patient } });
  });
});
