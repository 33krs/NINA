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
const APPOINTMENT = '44444444-4444-4444-8444-444444444444';
const ENCOUNTER = '55555555-5555-4555-8555-555555555555';

const principal = (code: string) => ({ code, isPrincipal: true });
const secondary = (code: string) => ({ code, isPrincipal: false });

/**
 * The refusals a client gets before the database is touched (docs/encounter-
 * diagnosis.md, S4): the real application module over a database double that
 * must never be reached.
 */
describe('encounter diagnoses refused over HTTP', () => {
  const prisma = {
    appointment: { findUnique: jest.fn() },
    patient: { findUnique: jest.fn() },
    encounter: { findUnique: jest.fn(), findFirst: jest.fn() },
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
  };
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.withAccessBoundary(() => ({
          verifier: {
            verifySession: async (value: unknown) =>
              value === 'student.access.token'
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

  beforeEach(() => jest.clearAllMocks());
  afterAll(async () => app?.close());

  const send = async (
    method: 'POST' | 'PATCH',
    path: string,
    body: unknown,
  ) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        cookie: '__Host-nina-access=student.access.token',
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      body: (await response.json()) as {
        error?: { code: string; details?: { field: string }[] };
      },
    };
  };
  const create = (diagnoses: unknown) =>
    send('POST', '/encounters', {
      appointmentId: APPOINTMENT,
      status: 'IN_PROGRESS',
      diagnoses,
    });
  const update = (diagnoses: unknown) =>
    send('PATCH', `/encounters/${ENCOUNTER}`, { diagnoses });

  const MALFORMED: Array<[string, unknown]> = [
    ['null', null],
    ['an object', principal('I10')],
    ['a string', 'I10'],
    ['a number', 1],
    ['an item that is a string', ['I10']],
    ['an item that is null', [null]],
    ['an item without a code', [{ isPrincipal: true }]],
    ['an item without isPrincipal', [{ code: 'I10' }]],
    ['a code that is a number', [{ code: 10, isPrincipal: true }]],
    ['isPrincipal as a string', [{ code: 'I10', isPrincipal: 'true' }]],
    ['isPrincipal as null', [{ code: 'I10', isPrincipal: null }]],
    ['an item with another key', [{ ...principal('I10'), name: 'x' }]],
  ];
  const SEMANTIC: Array<[string, unknown, string]> = [
    [
      'a code that is not in the catalog',
      [principal('Z99.9')],
      'diagnoses.0.code',
    ],
    ['a lowercase code', [principal('i10')], 'diagnoses.0.code'],
    [
      'a repeated code',
      [principal('I10'), secondary('I10')],
      'diagnoses.1.code',
    ],
    ['no principal', [secondary('I10')], 'diagnoses'],
    ['two principals', [principal('I10'), principal('K30')], 'diagnoses'],
  ];

  it.each([...MALFORMED])(
    'refuses %s with 400 and no database access, on create and on edit',
    async (_name, diagnoses) => {
      for (const result of [await create(diagnoses), await update(diagnoses)]) {
        expect(result.status).toBe(400);
        expect(result.body.error?.code).toBe('VALIDATION_FAILED');
      }
      expect(prisma.appointment.findUnique).not.toHaveBeenCalled();
      expect(prisma.encounter.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it.each(SEMANTIC)(
    'refuses %s with 400 naming the field, before any database access',
    async (_name, diagnoses, field) => {
      for (const result of [await create(diagnoses), await update(diagnoses)]) {
        expect(result.status).toBe(400);
        expect(result.body.error?.code).toBe('VALIDATION_FAILED');
        expect(
          result.body.error?.details?.map((detail) => detail.field),
        ).toEqual([field]);
      }
      expect(prisma.appointment.findUnique).not.toHaveBeenCalled();
      expect(prisma.encounter.findUnique).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('refuses eleven diagnoses', async () => {
    const eleven = [
      principal('A09'),
      ...[
        'B34.9',
        'D50.9',
        'E03.9',
        'E11.9',
        'E66.9',
        'E78.5',
        'F32.0',
        'F41.9',
        'F51.0',
      ].map(secondary),
      secondary('G43.9'),
    ];
    for (const result of [await create(eleven), await update(eleven)])
      expect(result.status).toBe(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
