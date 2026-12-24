import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '00000000-0000-4000-8000-000000000001';
const ROW = {
  id: ID,
  code: 'FARMACIA',
  name: 'Bodega de farmacia',
  storageOnly: false,
  isActive: true,
  createdAt: new Date('2026-12-29T12:00:00Z'),
};

describe('warehouses over HTTP (dependency doubles)', () => {
  const tx = { $queryRaw: jest.fn(async () => [] as unknown[]) };
  const prisma = {
    warehouse: {
      findMany: jest.fn(async () => [ROW]),
      create: jest.fn(async (): Promise<typeof ROW> => ROW),
    },
    $transaction: jest.fn(async (work: (client: typeof tx) => unknown) =>
      work(tx),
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

  it('lists the warehouses for every clinical role and nobody else', async () => {
    for (const role of ['STUDENT', 'INSTRUCTOR', 'ADMIN'])
      expect((await call('GET', '/warehouses', undefined, role))[0]).toBe(200);
    expect((await call('GET', '/warehouses', undefined, null))[0]).toBe(401);
    expect((await call('GET', '/warehouses', undefined, 'OTHER'))[0]).toBe(403);
  });

  it('lets only an admin or an instructor write', async () => {
    const body = { code: 'BODEGA-2', name: 'Segunda' };

    expect((await call('POST', '/warehouses', body, 'STUDENT'))[0]).toBe(403);
    expect(
      (await call('PATCH', `/warehouses/${ID}`, { name: 'x' }, 'STUDENT'))[0],
    ).toBe(403);
    expect(prisma.warehouse.create).not.toHaveBeenCalled();
    for (const role of ['INSTRUCTOR', 'ADMIN'])
      expect((await call('POST', '/warehouses', body, role))[0]).toBe(201);
  });

  it.each([
    ['no code', { name: 'Segunda' }],
    ['a code in lower case', { code: 'bodega', name: 'Segunda' }],
    ['a code with spaces', { code: 'BODEGA 2', name: 'Segunda' }],
    ['a code of one character', { code: 'B', name: 'Segunda' }],
    ['no name', { code: 'BODEGA-2' }],
    ['a blank name', { code: 'BODEGA-2', name: '   ' }],
    ['a name of 81 characters', { code: 'BODEGA-2', name: 'x'.repeat(81) }],
    [
      'storageOnly as text',
      { code: 'BODEGA-2', name: 'S', storageOnly: 'yes' },
    ],
    ['storageOnly as null', { code: 'BODEGA-2', name: 'S', storageOnly: null }],
    ['name as null', { code: 'BODEGA-2', name: null }],
    ['an extra field', { code: 'BODEGA-2', name: 'S', isActive: false }],
  ])('refuses to create with %s', async (_label, body) => {
    prisma.warehouse.create.mockClear();

    expect(await call('POST', '/warehouses', body, 'ADMIN')).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    expect(prisma.warehouse.create).not.toHaveBeenCalled();
  });

  it('answers 409 when the code is taken', async () => {
    prisma.warehouse.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { modelName: 'Warehouse', target: ['code'] },
      }),
    );

    expect(
      await call(
        'POST',
        '/warehouses',
        { code: 'FARMACIA', name: 'Otra' },
        'ADMIN',
      ),
    ).toEqual([409, 'WAREHOUSE_CODE_TAKEN']);
  });

  it.each([
    ['a name of 0 characters', ID, { name: '' }],
    ['isActive as text', ID, { isActive: 'no' }],
    ['name as null', ID, { name: null }],
    ['storageOnly as null', ID, { storageOnly: null }],
    ['isActive as null', ID, { isActive: null }],
    ['a code (it never changes)', ID, { code: 'OTRO' }],
    ['nothing to change', ID, {}],
  ])('refuses to update with %s', async (_label, id, body) => {
    expect(await call('PATCH', `/warehouses/${id}`, body, 'ADMIN')).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
  });

  it.each([
    ['no csrf header', { 'x-nina-csrf-protection': undefined }],
    ['a csrf header other than 1', { 'x-nina-csrf-protection': '0' }],
    ['a foreign origin', { origin: 'https://evil.example' }],
    ['no origin', { origin: undefined }],
    ['text/plain', { 'content-type': 'text/plain' }],
    ['no content type', { 'content-type': undefined }],
  ])('refuses a write with %s, even from an admin', async (_label, headers) => {
    prisma.warehouse.create.mockClear();
    const body = { code: 'BODEGA-2', name: 'Segunda' };

    expect((await call('POST', '/warehouses', body, 'ADMIN', headers))[0]).toBe(
      403,
    );
    expect(
      (
        await call(
          'PATCH',
          `/warehouses/${ID}`,
          { name: 'x' },
          'ADMIN',
          headers,
        )
      )[0],
    ).toBe(403);
    expect(prisma.warehouse.create).not.toHaveBeenCalled();
  });

  it('refuses an id that is not a UUID', async () => {
    expect(
      (await call('PATCH', '/warehouses/nope', { name: 'x' }, 'ADMIN'))[0],
    ).toBe(400);
  });

  it('answers 404 for a warehouse that is not there', async () => {
    expect(
      await call('PATCH', `/warehouses/${ID}`, { name: 'Nueva' }, 'INSTRUCTOR'),
    ).toEqual([404, 'WAREHOUSE_NOT_FOUND']);
  });
});
