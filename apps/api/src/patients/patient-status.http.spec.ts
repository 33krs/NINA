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
const token = (role: string) => `${role.toLowerCase()}.access.token`;
const ACTIVE = '11111111-1111-4111-8111-111111111111';
const PASSIVE = '22222222-2222-4222-8222-222222222222';
const MISSING = '33333333-3333-4333-8333-333333333333';

type Lookup = { where: { id: string; isSimulated?: boolean } };
type Body = { data?: Record<string, unknown>; error?: { code: string } };

/**
 * The real application module and the real service over an in-memory database
 * double: the lookup with the simulated filter finds the active and the passive
 * patient; any other id behaves as absent (a real patient is the same).
 */
describe('passive patients over HTTP', () => {
  const stored: Record<string, Record<string, unknown>> = {
    [ACTIVE]: { id: ACTIVE, isSimulated: true, status: 'ACTIVE' },
    [PASSIVE]: { id: PASSIVE, isSimulated: true, status: 'PASSIVE' },
  };
  const prisma = {
    patient: {
      findUnique: jest.fn(async ({ where }: Lookup) =>
        where.isSimulated === true ? (stored[where.id] ?? null) : null,
      ),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: Record<string, unknown>;
        }) => {
          stored[where.id] = { ...stored[where.id], ...data };
          return { count: 1 };
        },
      ),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
    },
    $transaction: jest.fn(async (work: Promise<unknown>[]) =>
      Promise.all(work),
    ),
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

  beforeEach(() => {
    jest.clearAllMocks();
    stored[ACTIVE] = { id: ACTIVE, isSimulated: true, status: 'ACTIVE' };
    stored[PASSIVE] = { id: PASSIVE, isSimulated: true, status: 'PASSIVE' };
  });

  afterAll(async () => app?.close());

  const call = async (
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    signedIn = true,
  ) => {
    // Like the web client: a POST declares JSON, with an empty object.
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        ...(signedIn
          ? { cookie: `__Host-nina-access=${token('STUDENT')}` }
          : {}),
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        ...(method === 'POST' ? { 'content-type': 'application/json' } : {}),
      },
      ...(method === 'POST' ? { body: '{}' } : {}),
    });
    return { status: response.status, body: (await response.json()) as Body };
  };

  it('passivates an active patient and answers with it', async () => {
    const result = await call('POST', `/patients/${ACTIVE}/passivate`);

    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject({ id: ACTIVE, status: 'PASSIVE' });
    expect(prisma.patient.updateMany).toHaveBeenCalledTimes(1);
  });

  it('reactivates a passive patient and answers with it', async () => {
    const result = await call('POST', `/patients/${PASSIVE}/reactivate`);

    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject({ id: PASSIVE, status: 'ACTIVE' });
  });

  it('repeats either operation without writing', async () => {
    const again = await call('POST', `/patients/${PASSIVE}/passivate`);
    const alreadyActive = await call('POST', `/patients/${ACTIVE}/reactivate`);

    expect([again.status, alreadyActive.status]).toEqual([200, 200]);
    expect(prisma.patient.updateMany).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown or real patient and 400 for a malformed id', async () => {
    const missing = await call('POST', `/patients/${MISSING}/passivate`);
    const malformed = await call('POST', '/patients/not-a-uuid/reactivate');

    expect(missing.status).toBe(404);
    expect(missing.body.error?.code).toBe('PATIENT_NOT_FOUND');
    expect(malformed.status).toBe(400);
    expect(prisma.patient.updateMany).not.toHaveBeenCalled();
  });

  it('requires a session', async () => {
    const result = await call('POST', `/patients/${ACTIVE}/passivate`, false);

    expect(result.status).toBe(401);
    expect(prisma.patient.updateMany).not.toHaveBeenCalled();
  });

  it('lists the active patients by default, the passive or all on request', async () => {
    const where = () =>
      (
        prisma.patient.findMany.mock.calls.at(-1) as unknown as [
          { where: unknown },
        ]
      )[0].where;

    expect((await call('GET', '/patients')).status).toBe(200);
    expect(where()).toEqual({ isSimulated: true, status: 'ACTIVE' });
    await call('GET', '/patients?status=PASSIVE');
    expect(where()).toEqual({ isSimulated: true, status: 'PASSIVE' });
    await call('GET', '/patients?status=ALL');
    expect(where()).toEqual({ isSimulated: true });
  });

  it('refuses an unknown status filter', async () => {
    const result = await call('GET', '/patients?status=DELETED');

    expect(result.status).toBe(400);
    expect(result.body.error?.code).toBe('VALIDATION_FAILED');
  });

  it('still reads a passive patient by id', async () => {
    const result = await call('GET', `/patients/${PASSIVE}`);

    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject({ id: PASSIVE, status: 'PASSIVE' });
  });

  it('keeps deleting denied: passivating replaces it', async () => {
    const result = await call('DELETE', `/patients/${ACTIVE}`);

    expect(result.status).toBe(403);
  });
});
