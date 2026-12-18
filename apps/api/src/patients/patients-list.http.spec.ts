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

type ListQuery = { where: Record<string, unknown>; skip: number; take: number };

/**
 * The real application module and the real service over an in-memory database
 * double, so the role guard, the query validation, and the response envelope
 * are all exercised.
 */
describe('patient list and search over HTTP', () => {
  const row = { id: 'p1', firstName: 'Ada', lastName: 'Lovelace' };
  const prisma = {
    patient: {
      findMany: jest.fn<(query: ListQuery) => Promise<unknown[]>>(async () => [
        row,
      ]),
      count: jest.fn<(query: unknown) => Promise<number>>(async () => 41),
    },
    // A search resolves its page of ids with a raw query, in one transaction.
    $queryRaw: jest.fn(async (query: { sql: string }) =>
      query.sql.includes('count(*)') ? [{ total: 41 }] : [{ id: 'p1' }],
    ),
    $transaction: jest.fn(
      async (
        work: Promise<unknown>[] | ((tx: unknown) => Promise<unknown>),
      ): Promise<unknown> =>
        Array.isArray(work) ? Promise.all(work) : work(prisma),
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
    prisma.patient.findMany.mockClear();
    prisma.patient.count.mockClear();
    prisma.$queryRaw.mockClear();
  });

  afterAll(async () => app?.close());

  const list = async (query: string, role?: string) => {
    const response = await fetch(`${url}/patients${query}`, {
      headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {},
    });
    return {
      status: response.status,
      body: (await response.json()) as {
        data?: unknown;
        meta?: unknown;
        error?: unknown;
      },
    };
  };

  it('answers 401 without a session and never reaches the database', async () => {
    const result = await list('');

    expect(result.status).toBe(401);
    expect(prisma.patient.findMany).not.toHaveBeenCalled();
  });

  it('keeps reading a zero-padded page as the same number', async () => {
    const result = await list('?page=007', 'ADMIN');

    expect(result.status).toBe(200);
    expect(result.body.meta).toMatchObject({ page: 7 });
    expect(prisma.patient.findMany.mock.calls[0][0].skip).toBe(6 * 20);
  });

  it('answers a field-level 400 for a NUL character in the search and never queries', async () => {
    const result = await list('?search=ada%00', 'ADMIN');

    expect(result.status).toBe(400);
    expect(result.body.error).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'search must not contain a NUL character',
      details: [
        { field: 'search', message: 'search must not contain a NUL character' },
      ],
    });
    expect(prisma.patient.findMany).not.toHaveBeenCalled();
  });

  it.each(ROLES)('lets %s list one page inside the envelope', async (role) => {
    const result = await list('?page=2', role);

    expect(result).toEqual({
      status: 200,
      body: { data: [row], meta: { total: 41, page: 2, pageSize: 20 } },
    });
  });

  it('searches without caring for accents and keeps only simulated patients', async () => {
    const result = await list('?search=mu%C3%B1oz', 'STUDENT');

    expect(result).toEqual({
      status: 200,
      body: { data: [row], meta: { total: 41, page: 1, pageSize: 20 } },
    });
    const page = prisma.$queryRaw.mock.calls
      .map(([query]) => query as unknown as { sql: string; values: unknown[] })
      .find((query) => !query.sql.includes('count(*)'))!;
    expect(page.sql).toContain('unaccent(');
    expect(page.sql).toContain('"isSimulated"');
    expect(page.values).toContain('muñoz');
    expect(prisma.patient.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['p1'] } },
    });
  });

  it('lists without a search straight from the table, never calling unaccent', async () => {
    await list('', 'STUDENT');

    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    // The default list is the active patients: a passive one is left out.
    expect(prisma.patient.findMany.mock.calls[0][0].where).toEqual({
      isSimulated: true,
      status: 'ACTIVE',
    });
  });

  it.each([
    '0',
    '-1',
    '1.5',
    'abc',
    '2147483648',
    // Read as 100, 16, 5 and 5 by `Number`, never canonical page numbers.
    '1e2',
    '0x10',
    '%2B5',
    '%205',
    '5%20',
    // A repeated parameter arrives as an array.
    '1&page=2',
  ])('refuses page=%s with a field-level 400', async (page) => {
    const result = await list(`?page=${page}`, 'ADMIN');

    expect(result.status).toBe(400);
    expect(result.body.error).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
    });
    // One entry per violated rule, all on the offending field.
    const { details } = result.body.error as {
      details: { field: string }[];
    };
    expect(details.length).toBeGreaterThan(0);
    expect(details.every((detail) => detail.field === 'page')).toBe(true);
    expect(prisma.patient.findMany).not.toHaveBeenCalled();
  });

  it.each(['isSimulated=false', 'pageSize=500', 'familyId=x'])(
    'refuses the unknown query parameter %s',
    async (query) => {
      const result = await list(`?${query}`, 'ADMIN');

      expect(result.status).toBe(400);
      expect(prisma.patient.findMany).not.toHaveBeenCalled();
    },
  );
});
