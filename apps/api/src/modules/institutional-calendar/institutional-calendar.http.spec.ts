import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '00000000-0000-4000-8000-000000000001';
const DAY = '2999-01-01';
const ROW = {
  id: ID,
  day: new Date(`${DAY}T00:00:00Z`),
  type: 'GENERAL',
  reason: 'Feriado',
  blockedAt: new Date('2026-12-29T12:00:00Z'),
  blockedBy: { id: ID, username: 'u' },
};

describe('institutional calendar over HTTP (dependency doubles)', () => {
  const prisma = {
    calendarBlock: {
      findMany: jest.fn(async () => [ROW]),
      create: jest.fn(async () => ROW),
      findFirst: jest.fn(async (): Promise<typeof ROW | null> => ROW),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    appointment: { findMany: jest.fn(async () => [] as unknown[]) },
    patient: { findMany: jest.fn(async () => [] as unknown[]) },
    $queryRaw: jest.fn(async () => [] as unknown[]),
    // Blocking a day runs in a transaction; the double is its own.
    $transaction: jest.fn(
      async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
        fn(prisma),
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
              typeof value === 'string'
                ? {
                    sessionId: ID,
                    account: {
                      id: ID,
                      username: 'u',
                      role: value.split('.')[1] as 'STUDENT',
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
      .overrideProvider('PHARMACY_REDIS')
      .useValue({ isOpen: false })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterAll(async () => app?.close());

  const call = async (
    method: string,
    path: string,
    body?: object,
    role: string | null = 'STUDENT',
    headers: Record<string, string | undefined> = {},
  ) => {
    const sent: Record<string, string | undefined> = {
      ...(body ? { 'content-type': 'application/json' } : {}),
      origin: ORIGIN,
      'x-nina-csrf-protection': '1',
      ...(role ? { cookie: `__Host-nina-access=t.${role}.x` } : {}),
      ...headers,
    };
    const response = await fetch(`${url}${path}`, {
      method,
      headers: Object.fromEntries(
        Object.entries(sent).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      ),
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = (await response.json()) as {
      data?: unknown;
      error?: { code: string };
    };
    return [response.status, json.error?.code ?? json.data] as const;
  };

  const READ = `/institutional-calendar?from=${DAY}&to=${DAY}`;
  const BLOCKS = '/institutional-calendar/blocks';
  const block = { day: DAY, type: 'GENERAL', reason: 'Feriado' };

  it('is read by every clinical role and nobody else', async () => {
    for (const role of ['STUDENT', 'INSTRUCTOR', 'ADMIN'])
      expect(await call('GET', READ, undefined, role)).toEqual([
        200,
        {
          blocks: [
            {
              id: ID,
              day: DAY,
              type: 'GENERAL',
              reason: 'Feriado',
              blockedAt: '2026-12-29T12:00:00.000Z',
              blockedBy: { id: ID, username: 'u' },
            },
          ],
          deliveries: [],
          appointments: [],
        },
      ]);
    expect((await call('GET', READ, undefined, null))[0]).toBe(401);
    expect((await call('GET', READ, undefined, 'OTHER'))[0]).toBe(403);
  });

  it('lets only an admin or an instructor block and unblock', async () => {
    const removal = `${BLOCKS}/${ID}/removal`;
    expect((await call('POST', BLOCKS, block, 'STUDENT'))[0]).toBe(403);
    expect((await call('POST', removal, {}, 'STUDENT'))[0]).toBe(403);
    expect(prisma.calendarBlock.create).not.toHaveBeenCalled();
    expect(prisma.calendarBlock.updateMany).not.toHaveBeenCalled();
    for (const role of ['INSTRUCTOR', 'ADMIN']) {
      expect((await call('POST', BLOCKS, block, role))[0]).toBe(201);
      expect((await call('POST', removal, {}, role))[0]).toBe(200);
    }
  });

  it.each([
    ['no day', { day: undefined }],
    ['an impossible day', { day: '2999-02-30' }],
    ['a day with a time', { day: `${DAY}T00:00:00Z` }],
    ['another type', { type: 'OTHER' }],
    ['no reason', { reason: undefined }],
    ['a blank reason', { reason: '   ' }],
    ['a reason of 201 characters', { reason: 'x'.repeat(201) }],
    ['an extra field', { blockedById: ID }],
  ])('refuses %s', async (_label, change) => {
    prisma.calendarBlock.create.mockClear();
    expect(
      (await call('POST', BLOCKS, { ...block, ...change }, 'ADMIN'))[0],
    ).toBe(400);
    expect(prisma.calendarBlock.create).not.toHaveBeenCalled();
  });

  it.each(['', `?from=${DAY}`, `?from=${DAY}&to=nope`])(
    'refuses the range "%s"',
    async (query) => {
      expect((await call('GET', `/institutional-calendar${query}`))[0]).toBe(
        400,
      );
    },
  );

  it('answers 404 for a block that is not there, and 400 for a malformed id', async () => {
    prisma.calendarBlock.findFirst.mockResolvedValueOnce(null);
    expect(await call('POST', `${BLOCKS}/${ID}/removal`, {}, 'ADMIN')).toEqual([
      404,
      'CALENDAR_BLOCK_NOT_FOUND',
    ]);
    expect((await call('POST', `${BLOCKS}/nope/removal`, {}, 'ADMIN'))[0]).toBe(
      400,
    );
  });
});
