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
describe('patient encounter history over HTTP', () => {
  const encounter = {
    id: 'e1',
    patientId: SIMULATED,
    date: '2026-10-10T10:00:00.000Z',
    status: 'COMPLETED',
  };
  const prisma = {
    patient: {
      findUnique: jest.fn(async ({ where }: PatientLookup) =>
        where.id === SIMULATED && where.isSimulated === true
          ? { id: SIMULATED }
          : null,
      ),
    },
    encounter: {
      findMany: jest.fn<(query: unknown) => Promise<unknown[]>>(async () => [
        encounter,
      ]),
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
    prisma.encounter.findMany.mockClear();
  });

  afterAll(async () => app?.close());

  const history = async (id: string, role?: string) => {
    const response = await fetch(`${url}/patients/${id}/encounters`, {
      headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {},
    });
    return {
      status: response.status,
      body: (await response.json()) as { data?: unknown; error?: unknown },
    };
  };

  it('answers 401 without a session and never reaches the database', async () => {
    const result = await history(SIMULATED);

    expect(result.status).toBe(401);
    expect(prisma.encounter.findMany).not.toHaveBeenCalled();
  });

  it.each(ROLES)(
    'lets %s read the history inside the envelope',
    async (role) => {
      const result = await history(SIMULATED, role);

      expect(result).toEqual({ status: 200, body: { data: [encounter] } });
      expect(prisma.encounter.findMany).toHaveBeenCalledWith({
        where: { patientId: SIMULATED },
        orderBy: [{ date: 'desc' }, { id: 'desc' }],
      });
    },
  );

  it.each(['a real', 'a missing'])(
    'answers the same 404 for %s patient',
    async (kind) => {
      const id =
        kind === 'a real' ? REAL : '66666666-6666-4666-8666-666666666666';
      const result = await history(id, 'STUDENT');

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
      expect(prisma.encounter.findMany).not.toHaveBeenCalled();
    },
  );

  it('refuses an id that is not a UUID', async () => {
    const result = await history('not-a-uuid', 'ADMIN');

    expect(result.status).toBe(400);
    expect(prisma.encounter.findMany).not.toHaveBeenCalled();
  });
});
