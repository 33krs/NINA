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
const TOKEN = 'student.access.token';
const PATIENT = '44444444-4444-4444-8444-444444444444';

/**
 * The real application module and the real validation over an in-memory
 * database double. `Date` turns 2024-02-31 into the 1st of March, so a birth
 * date that does not exist must be refused before it reaches the database.
 */
describe('the birth date of a patient over HTTP', () => {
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
      create: jest.fn(async (query: { data: object }) => ({
        id: 'new',
        ...query.data,
      })),
      update: jest.fn(async (query: { data: object }) => ({
        id: PATIENT,
        ...query.data,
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
            verifySession: async (value: unknown) =>
              value === TOKEN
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
    prisma.patient.create.mockClear();
    prisma.patient.update.mockClear();
  });

  afterAll(async () => app?.close());

  const write = async (
    method: 'POST' | 'PATCH',
    path: string,
    body: unknown,
  ) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        cookie: `__Host-nina-access=${TOKEN}`,
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      code: ((await response.json()) as { error?: { code?: string } }).error
        ?.code,
    };
  };
  const create = (dateOfBirth: string) =>
    write('POST', '/patients', {
      rut: '12.345.678-9',
      firstName: 'Ada',
      lastName: 'Lovelace',
      dateOfBirth,
      sex: 'FEMALE',
      healthInsurance: 'NONE',
    });
  const edit = (dateOfBirth: string) =>
    write('PATCH', `/patients/${PATIENT}`, { dateOfBirth });

  // The first four exist in the calendar of no year; 1900 was not a leap year.
  const MISSING_DAYS = [
    '2024-02-31',
    '2024-04-31',
    '2023-02-29',
    '1900-02-29',
    '2024-02-31T00:00:00.000Z',
  ];
  // Already refused before this check existed: the previous behavior stays.
  const NOT_DATES = ['yesterday', '', '2024-13-01', '2024-00-10'];
  const REAL_DAYS = [
    '1990-05-17',
    '2024-02-29',
    '2000-02-29',
    '1990-05-17T00:00:00.000Z',
  ];
  const refused = { status: 400, code: 'VALIDATION_FAILED' };

  it.each([...MISSING_DAYS, ...NOT_DATES])(
    'refuses to create a patient born on %p',
    async (day) => {
      expect(await create(day)).toEqual(refused);
      expect(prisma.patient.create).not.toHaveBeenCalled();
    },
  );

  it.each([...MISSING_DAYS, ...NOT_DATES])(
    'refuses to move a birth date to %p',
    async (day) => {
      expect(await edit(day)).toEqual(refused);
      expect(prisma.patient.update).not.toHaveBeenCalled();
    },
  );

  it.each(REAL_DAYS)('creates a patient born on %p', async (day) => {
    expect(await create(day)).toEqual({ status: 201, code: undefined });
    expect(prisma.patient.create).toHaveBeenCalledTimes(1);
  });

  it.each(REAL_DAYS)('moves a birth date to %p', async (day) => {
    expect(await edit(day)).toEqual({ status: 200, code: undefined });
    expect(prisma.patient.update).toHaveBeenCalledTimes(1);
  });

  it('still lets an update leave the birth date alone', async () => {
    const result = await write('PATCH', `/patients/${PATIENT}`, {
      firstName: 'Augusta',
    });

    expect(result).toEqual({ status: 200, code: undefined });
  });
});
