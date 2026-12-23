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
const PATIENT = '44444444-4444-4444-8444-444444444444';
const ENTRY = '11111111-1111-4111-8111-111111111111';

/** The real application module and the real service over a database double. */
describe('appointment waitlist over HTTP', () => {
  const prisma = {
    waitlistEntry: {
      findMany: jest.fn(async () => []),
      create: jest.fn(async () => ({ id: ENTRY })),
      deleteMany: jest.fn(async () => ({ count: 1 })),
    },
    $queryRaw: jest.fn(async () => [{ status: 'ACTIVE', isActive: true }]),
    $transaction: jest.fn(async (work: (tx: unknown) => Promise<unknown>) =>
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
    jest.clearAllMocks();
  });

  afterAll(async () => app?.close());

  const call = async (
    method: string,
    path: string,
    { body, role = 'STUDENT' }: { body?: object; role?: string | null } = {},
  ) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        ...(role ? { cookie: `__Host-nina-access=${token(role)}` } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text ? (JSON.parse(text) as { error?: { code: string } }) : null,
    };
  };

  it('adds a patient with who added it', async () => {
    const result = await call('POST', '/waitlist', {
      body: {
        patientId: PATIENT,
        professionalId: '00000000-0000-4000-8000-000000000001',
      },
    });

    expect(result.status).toBe(201);
    expect(prisma.waitlistEntry.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          patientId: PATIENT,
          professionalId: '00000000-0000-4000-8000-000000000001',
          createdById: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
        },
      }),
    );
  });

  it('lists the entries of the professional asked for', async () => {
    const result = await call(
      'GET',
      '/waitlist?professionalId=00000000-0000-4000-8000-000000000001',
    );

    expect(result.status).toBe(200);
    expect(result.body).toEqual({ data: [] });
    expect(prisma.waitlistEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { professionalId: '00000000-0000-4000-8000-000000000001' },
      }),
    );
  });

  it('removes an entry, and answers 404 for one that is gone', async () => {
    expect((await call('DELETE', `/waitlist/${ENTRY}`)).status).toBe(204);

    prisma.waitlistEntry.deleteMany.mockResolvedValueOnce({ count: 0 });
    const gone = await call('DELETE', `/waitlist/${ENTRY}`);
    expect(gone.status).toBe(404);
    expect(gone.body?.error?.code).toBe('WAITLIST_ENTRY_NOT_FOUND');
  });

  it.each([
    ['GET', '/waitlist', undefined],
    [
      'POST',
      '/waitlist',
      {
        patientId: 'x',
        professionalId: '00000000-0000-4000-8000-000000000001',
      },
    ],
    ['POST', '/waitlist', { patientId: PATIENT, professionalId: ' ' }],
    ['DELETE', '/waitlist/x', undefined],
  ])('refuses a malformed %s %s', async (method, path, body) => {
    expect((await call(method, path, { body })).status).toBe(400);
    expect(prisma.waitlistEntry.create).not.toHaveBeenCalled();
    expect(prisma.waitlistEntry.deleteMany).not.toHaveBeenCalled();
  });

  it('asks for a session', async () => {
    const result = await call(
      'GET',
      '/waitlist?professionalId=00000000-0000-4000-8000-000000000001',
      {
        role: null,
      },
    );

    expect(result.status).toBe(401);
  });
});
