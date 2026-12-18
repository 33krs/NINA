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
const ADMIN = 'admin.access.token';
const REAL_FAMILY = '11111111-1111-4111-8111-111111111111';
const SIMULATED_FAMILY = '22222222-2222-4222-8222-222222222222';
const MISSING_FAMILY = '33333333-3333-4333-8333-333333333333';
const PATIENT = '44444444-4444-4444-8444-444444444444';

type FamilyLookup = { where: { id: string; isSimulated?: boolean } };
type PatientWrite = { where?: { id: string }; data: Record<string, unknown> };

/**
 * The real application module and the real services over an in-memory
 * database double: a family lookup that includes the simulated filter finds
 * only the simulated family.
 */
describe('patient family link over HTTP', () => {
  const prisma = {
    // The row lock a write transaction takes first: an active patient.
    $queryRaw: jest.fn(async () => [{ status: 'ACTIVE' }]),
    // The callback form runs against this same double.
    $transaction: async (
      work: (tx: unknown) => Promise<unknown>,
    ): Promise<unknown> => work(prisma),
    family: {
      findUnique: jest.fn(async ({ where }: FamilyLookup) =>
        where.id === SIMULATED_FAMILY ? { id: SIMULATED_FAMILY } : null,
      ),
    },
    patient: {
      findUnique: jest.fn(async ({ where }: FamilyLookup) =>
        where.id === PATIENT ? { id: PATIENT, isSimulated: true } : null,
      ),
      create: jest.fn(async ({ data }: PatientWrite) => ({
        id: 'new',
        ...data,
      })),
      update: jest.fn(async ({ where, data }: PatientWrite) => ({
        id: where?.id,
        ...data,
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
            verifySession: async (token: unknown) =>
              token === ADMIN
                ? {
                    sessionId: '0f8fad5b-d9cb-469f-a165-70867728950e',
                    account: {
                      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
                      username: 'admin',
                      role: 'ADMIN' as const,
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
    prisma.patient.create.mockClear();
    prisma.patient.update.mockClear();
  });

  afterAll(async () => app?.close());

  const call = async (method: string, path: string, body: unknown) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        cookie: `__Host-nina-access=${ADMIN}`,
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const patient = {
    rut: '1-9',
    firstName: 'Ada',
    lastName: 'Lovelace',
    dateOfBirth: '1990-01-01',
    sex: 'FEMALE' as const,
    healthInsurance: 'NONE' as const,
  };
  const refusal = (familyId: string) => ({
    status: 400,
    body: {
      error: {
        statusCode: 400,
        code: 'INVALID_FAMILY_REFERENCE',
        message: `Family with id ${familyId} was not found`,
      },
    },
  });

  it.each([
    ['a real', REAL_FAMILY],
    ['a missing', MISSING_FAMILY],
  ])(
    'refuses %s family with the same 400 on create and update',
    async (_, id) => {
      expect(
        await call('POST', '/patients', { ...patient, familyId: id }),
      ).toEqual(refusal(id));
      expect(
        await call('PATCH', `/patients/${PATIENT}`, { familyId: id }),
      ).toEqual(refusal(id));
      expect(prisma.patient.create).not.toHaveBeenCalled();
      expect(prisma.patient.update).not.toHaveBeenCalled();
    },
  );

  it('accepts a simulated family and an explicit null', async () => {
    const linked = await call('POST', '/patients', {
      ...patient,
      familyId: SIMULATED_FAMILY,
    });
    expect(linked.status).toBe(201);
    expect(linked.body).toMatchObject({
      data: { familyId: SIMULATED_FAMILY, isSimulated: true },
    });
    const unlinked = await call('PATCH', `/patients/${PATIENT}`, {
      familyId: null,
    });
    expect(unlinked.status).toBe(200);
    expect(unlinked.body).toMatchObject({ data: { familyId: null } });
  });
});
