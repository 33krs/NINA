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
const ACTOR = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const token = (role: string) => `${role.toLowerCase()}.access.token`;
const SIMULATED = '44444444-4444-4444-8444-444444444444';
const REAL = '55555555-5555-4555-8555-555555555555';

type PatientLookup = { where: { id: string; isSimulated?: boolean } };

/**
 * The real application module and service over an in-memory database double:
 * only the simulated patient is found, through the simulated filter.
 */
describe('patient supervision calendar over HTTP', () => {
  const born = { dateOfBirth: new Date('2026-01-15T00:00:00.000Z') };
  const prisma = {
    patient: {
      findUnique: jest.fn(async ({ where }: PatientLookup) =>
        where.id === SIMULATED && where.isSimulated === true ? born : null,
      ),
    },
    healthControlRecord: {
      findMany: jest.fn(async (): Promise<unknown[]> => []),
    },
    $transaction: jest.fn(),
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn(),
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
                      id: ACTOR,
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

  const calendar = async (id: string, role?: string) => {
    const response = await fetch(`${url}/patients/${id}/supervision-calendar`, {
      headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {},
    });
    return {
      status: response.status,
      body: (await response.json()) as {
        data?: {
          applies: boolean;
          controls: Array<{
            code: string;
            kind: string;
            periodFrom: string;
            periodTo: string;
            lateTo: string | null;
            status: string;
            performedOn: string | null;
            timing: string | null;
          }>;
        };
        error?: unknown;
      },
    };
  };

  it('answers 401 without a session and never reaches the database', async () => {
    const result = await calendar(SIMULATED);

    expect(result.status).toBe(401);
    expect(prisma.patient.findUnique).not.toHaveBeenCalled();
  });

  it.each(ROLES)(
    'computes the calendar for %s from the date of birth of the patient',
    async (role) => {
      const result = await calendar(SIMULATED, role);

      expect(result.status).toBe(200);
      expect(result.body.data?.applies).toBe(true);
      const controls = result.body.data?.controls ?? [];
      expect(controls).toHaveLength(19);
      expect(controls[0]).toMatchObject({
        code: 'CONTROL_DYAD',
        kind: 'CONTROL',
        periodFrom: '2026-01-15',
        periodTo: '2026-01-24',
        lateTo: '2026-02-12',
      });
      expect(controls.find((c) => c.code === 'NUTRITION_5M')).toMatchObject({
        kind: 'NUTRITION',
        periodFrom: '2026-06-15',
        periodTo: '2026-07-14',
        lateTo: null,
      });
      expect(prisma.patient.findUnique).toHaveBeenCalledWith({
        where: { id: SIMULATED, isSimulated: true },
        select: { dateOfBirth: true },
      });
    },
  );

  it('answers a recorded control as done, with the day it was done and whether on time', async () => {
    prisma.healthControlRecord.findMany.mockResolvedValueOnce([
      { answers: { control: 'CONTROL_DYAD', performedOn: '2026-01-20' } },
      { answers: { control: 'CONTROL_1M', performedOn: '2026-03-01' } },
    ]);

    const result = await calendar(SIMULATED, 'STUDENT');

    const controls = result.body.data?.controls ?? [];
    expect(result.status).toBe(200);
    expect(controls[0]).toMatchObject({
      code: 'CONTROL_DYAD',
      status: 'DONE',
      performedOn: '2026-01-20',
      timing: 'IDEAL',
    });
    expect(controls[1]).toMatchObject({
      code: 'CONTROL_1M',
      status: 'DONE',
      performedOn: '2026-03-01',
      timing: 'LATE',
    });
    expect(controls.filter((c) => c.status === 'DONE')).toHaveLength(2);
    expect(
      controls.filter((c) => c.status !== 'DONE').every((c) => !c.performedOn),
    ).toBe(true);
  });

  it('answers 404 PATIENT_NOT_FOUND for a real patient', async () => {
    const result = await calendar(REAL, 'ADMIN');

    expect(result.status).toBe(404);
    expect(prisma.healthControlRecord.findMany).not.toHaveBeenCalled();
    expect(result.body).toEqual({
      error: {
        statusCode: 404,
        code: 'PATIENT_NOT_FOUND',
        message: 'Patient not found',
      },
    });
  });

  it('applies to no patient past the last period, and lists nothing', async () => {
    prisma.patient.findUnique.mockResolvedValueOnce({
      dateOfBirth: new Date('1990-05-20T00:00:00.000Z'),
    });

    const result = await calendar(SIMULATED, 'STUDENT');

    expect(result.status).toBe(200);
    expect(result.body.data).toEqual({ applies: false, controls: [] });
  });

  it('takes no lock and writes nothing: it is one read', async () => {
    const result = await calendar(SIMULATED, 'INSTRUCTOR');

    expect(result.status).toBe(200);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('refuses an id that is not a UUID', async () => {
    const result = await calendar('not-a-uuid', 'STUDENT');

    expect(result.status).toBe(400);
    expect(prisma.patient.findUnique).not.toHaveBeenCalled();
  });
});
