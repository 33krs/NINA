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
const ROLES = ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const;
const token = (role: string) => `${role.toLowerCase()}.access.token`;
const WITH_FAMILY = '44444444-4444-4444-8444-444444444444';
const WITHOUT_FAMILY = '77777777-7777-4777-8777-777777777777';
const REAL = '55555555-5555-4555-8555-555555555555';

type FamilySelect = Record<string, true>;
type PatientQuery = {
  where: { id: string; isSimulated?: boolean };
  include?: { family?: { select?: FamilySelect } };
};

// What the database holds for the family, including columns the API must not send.
const STORED_FAMILY = {
  id: '88888888-8888-4888-8888-888888888888',
  code: 'FAM-001',
  address: 'Calle Falsa 123',
  socialRiskLevel: 2,
  isSimulated: true,
};

const patientRow = (id: string, familyId: string | null) => ({
  id,
  rut: '12.345.678-9',
  firstName: 'Ada',
  lastName: 'Lovelace',
  dateOfBirth: '1990-01-01T00:00:00.000Z',
  familyId,
  isSimulated: true,
});

/**
 * The real application module and the real service over an in-memory database
 * double. The double honors `include.family.select`, so a read that asks for the
 * whole family gets the extra column and the test sees it.
 */
describe('patient detail over HTTP', () => {
  const prisma = {
    patient: {
      findUnique: jest.fn(async ({ where, include }: PatientQuery) => {
        if (where.isSimulated !== true) return null;
        const row =
          where.id === WITH_FAMILY
            ? patientRow(WITH_FAMILY, STORED_FAMILY.id)
            : where.id === WITHOUT_FAMILY
              ? patientRow(WITHOUT_FAMILY, null)
              : null;
        if (!row || !include?.family) return row;
        const select = include.family.select;
        const family =
          row.familyId === null
            ? null
            : select
              ? Object.fromEntries(
                  Object.entries(STORED_FAMILY).filter(([key]) => select[key]),
                )
              : STORED_FAMILY;
        return { ...row, family };
      }),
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
    prisma.patient.findUnique.mockClear();
  });

  afterAll(async () => app?.close());

  const detail = async (id: string, role?: string) => {
    const response = await fetch(`${url}/patients/${id}`, {
      headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {},
    });
    return {
      status: response.status,
      body: (await response.json()) as { data?: unknown; error?: unknown },
    };
  };

  it('answers 401 without a session and never reaches the database', async () => {
    const result = await detail(WITH_FAMILY);

    expect(result.status).toBe(401);
    expect(prisma.patient.findUnique).not.toHaveBeenCalled();
  });

  it.each(ROLES)(
    'lets %s read a patient with only the public fields of its family',
    async (role) => {
      const result = await detail(WITH_FAMILY, role);

      expect(result).toEqual({
        status: 200,
        body: {
          data: {
            ...patientRow(WITH_FAMILY, STORED_FAMILY.id),
            family: {
              id: STORED_FAMILY.id,
              code: 'FAM-001',
              address: 'Calle Falsa 123',
              socialRiskLevel: 2,
            },
          },
        },
      });
    },
  );

  it('answers a null family for a patient without one', async () => {
    const result = await detail(WITHOUT_FAMILY, 'STUDENT');

    expect(result.status).toBe(200);
    expect(result.body.data).toEqual({
      ...patientRow(WITHOUT_FAMILY, null),
      family: null,
    });
  });

  it.each(['a real', 'a missing'])(
    'answers the same 404 for %s patient',
    async (kind) => {
      const id =
        kind === 'a real' ? REAL : '66666666-6666-4666-8666-666666666666';
      const result = await detail(id, 'STUDENT');

      expect(result).toEqual({
        status: 404,
        body: {
          error: {
            statusCode: 404,
            code: 'PATIENT_NOT_FOUND',
            message: `Patient with id ${id} was not found`,
          },
        },
      });
    },
  );

  it('refuses an id that is not a UUID before reading', async () => {
    const result = await detail('not-a-uuid', 'ADMIN');

    expect(result.status).toBe(400);
    expect(prisma.patient.findUnique).not.toHaveBeenCalled();
  });
});
