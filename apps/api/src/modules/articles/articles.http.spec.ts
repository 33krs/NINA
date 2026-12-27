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
const ID = '00000000-0000-4000-8000-0000000000a1';
const ROW = {
  id: ID,
  code: 'PARACETAMOL-500',
  name: 'Paracetamol 500 mg',
  activePrinciple: 'Paracetamol',
  kind: 'MEDICATION',
  isActive: true,
  minimumStock: null,
  criticalStock: null,
};
const VALID = {
  code: 'GASA-10',
  name: 'Gasa estéril',
  kind: 'SUPPLY',
};

describe('articles over HTTP (dependency doubles)', () => {
  const prisma = {
    medication: {
      findMany: jest.fn(async () => [ROW]),
      // No article is stored, so an update finds nothing.
      findUnique: jest.fn(async (): Promise<typeof ROW | null> => null),
      create: jest.fn(async (): Promise<typeof ROW> => ROW),
      update: jest.fn(async (): Promise<typeof ROW> => ROW),
    },
    // A change locks its row and reads it in one transaction.
    $queryRaw: jest.fn(async () => []),
    $transaction: jest.fn(
      async (work: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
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

  it('lists the articles for every clinical role and nobody else', async () => {
    for (const role of ['STUDENT', 'INSTRUCTOR', 'ADMIN'])
      expect((await call('GET', '/articles', undefined, role))[0]).toBe(200);
    expect((await call('GET', '/articles', undefined, null))[0]).toBe(401);
    expect((await call('GET', '/articles', undefined, 'OTHER'))[0]).toBe(403);
  });

  it('lets only an admin or an instructor write', async () => {
    prisma.medication.create.mockClear();

    expect((await call('POST', '/articles', VALID, 'STUDENT'))[0]).toBe(403);
    expect(
      (await call('PATCH', `/articles/${ID}`, { name: 'x' }, 'STUDENT'))[0],
    ).toBe(403);
    expect(prisma.medication.create).not.toHaveBeenCalled();
    for (const role of ['INSTRUCTOR', 'ADMIN'])
      expect((await call('POST', '/articles', VALID, role))[0]).toBe(201);
  });

  it.each([
    [
      'a write without the csrf header',
      { 'x-nina-csrf-protection': undefined },
    ],
    ['a foreign origin', { origin: 'https://evil.example' }],
    ['text/plain', { 'content-type': 'text/plain' }],
  ])('refuses %s, even from an admin', async (_label, headers) => {
    prisma.medication.create.mockClear();

    expect((await call('POST', '/articles', VALID, 'ADMIN', headers))[0]).toBe(
      403,
    );
    expect(
      (
        await call('PATCH', `/articles/${ID}`, { name: 'x' }, 'ADMIN', headers)
      )[0],
    ).toBe(403);
    expect(prisma.medication.create).not.toHaveBeenCalled();
  });

  it.each([
    ['no code', { name: 'N', kind: 'SUPPLY' }],
    ['a code in lower case', { ...VALID, code: 'gasa' }],
    ['a code with spaces', { ...VALID, code: 'GASA 10' }],
    ['a code that starts with a hyphen', { ...VALID, code: '-GASA' }],
    ['a code of one character', { ...VALID, code: 'G' }],
    ['a code of 31 characters', { ...VALID, code: 'G'.repeat(31) }],
    ['no name', { code: 'GASA-10', kind: 'SUPPLY' }],
    ['a blank name', { ...VALID, name: '   ' }],
    ['a name of 121 characters', { ...VALID, name: 'x'.repeat(121) }],
    ['name as null', { ...VALID, name: null }],
    ['no kind', { code: 'GASA-10', name: 'Gasa' }],
    ['a kind that does not exist', { ...VALID, kind: 'DEVICE' }],
    [
      'a medication without an active principle',
      { ...VALID, kind: 'MEDICATION' },
    ],
    [
      'a medication with a blank active principle',
      { ...VALID, kind: 'MEDICATION', activePrinciple: '  ' },
    ],
    ['an active principle as null', { ...VALID, activePrinciple: null }],
    [
      'an active principle of 121 characters',
      { ...VALID, activePrinciple: 'x'.repeat(121) },
    ],
    ['an extra field', { ...VALID, isActive: false }],
    ['a blank strength', { ...VALID, strength: '  ' }],
    ['a strength as null', { ...VALID, strength: null }],
    ['a form of 121 characters', { ...VALID, form: 'x'.repeat(121) }],
    ['a mark as text', { ...VALID, renalPrecaution: 'true' }],
    ['a mark as null', { ...VALID, sentinel: null }],
    ['a mark as a number', { ...VALID, controlled: 1 }],
    ['a negative minimum stock', { ...VALID, minimumStock: -1 }],
    ['a minimum stock with decimals', { ...VALID, minimumStock: 1.5 }],
    ['a minimum stock as text', { ...VALID, minimumStock: '5' }],
    [
      'a minimum stock above the limit',
      { ...VALID, minimumStock: 1_000_000_001 },
    ],
    ['a critical stock as null', { ...VALID, criticalStock: null }],
    [
      'a critical stock above the minimum',
      { ...VALID, minimumStock: 1, criticalStock: 2 },
    ],
  ])('refuses to create with %s', async (_label, body) => {
    prisma.medication.create.mockClear();

    expect(await call('POST', '/articles', body, 'ADMIN')).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
    expect(prisma.medication.create).not.toHaveBeenCalled();
  });

  it('creates a supply with no active principle and a medication with one', async () => {
    expect((await call('POST', '/articles', VALID, 'ADMIN'))[0]).toBe(201);
    expect(
      (
        await call(
          'POST',
          '/articles',
          { ...VALID, kind: 'MEDICATION', activePrinciple: 'Paracetamol' },
          'ADMIN',
        )
      )[0],
    ).toBe(201);
  });

  it('takes the three marks, on a new article and on a change', async () => {
    const marks = {
      renalPrecaution: true,
      sentinel: true,
      controlled: true,
    };
    prisma.medication.create.mockClear();

    expect(
      (await call('POST', '/articles', { ...VALID, ...marks }, 'ADMIN'))[0],
    ).toBe(201);
    expect(prisma.medication.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining(marks) }),
    );
    for (const mark of Object.keys(marks)) {
      // A mark alone says something; no article is stored here to change.
      expect(
        await call('PATCH', `/articles/${ID}`, { [mark]: true }, 'ADMIN'),
      ).toEqual([404, 'ARTICLE_NOT_FOUND']);
      expect(
        await call('PATCH', `/articles/${ID}`, { [mark]: null }, 'ADMIN'),
      ).toEqual([400, 'VALIDATION_FAILED']);
    }
  });

  it('answers 409 when the code is taken', async () => {
    prisma.medication.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { modelName: 'Medication', target: ['code'] },
      }),
    );

    expect(await call('POST', '/articles', VALID, 'ADMIN')).toEqual([
      409,
      'ARTICLE_CODE_TAKEN',
    ]);
  });

  it.each([
    ['a name of 0 characters', ID, { name: '' }],
    ['isActive as text', ID, { isActive: 'no' }],
    ['a kind that does not exist', ID, { kind: 'DEVICE' }],
    ['name as null', ID, { name: null }],
    ['activePrinciple as null', ID, { activePrinciple: null }],
    ['kind as null', ID, { kind: null }],
    ['isActive as null', ID, { isActive: null }],
    ['a blank name', ID, { name: '   ' }],
    ['a blank active principle', ID, { activePrinciple: '   ' }],
    ['a name of 121 characters', ID, { name: 'x'.repeat(121) }],
    [
      'an active principle of 121 characters',
      ID,
      { activePrinciple: 'x'.repeat(121) },
    ],
    ['a blank strength', ID, { strength: ' ' }],
    ['a form as a number', ID, { form: 5 }],
    ['a code (it never changes)', ID, { code: 'OTRO' }],
    ['a negative critical stock', ID, { criticalStock: -1 }],
    ['a critical stock as text', ID, { criticalStock: '1' }],
    ['a minimum stock above the limit', ID, { minimumStock: 1_000_000_001 }],
    ['nothing to change', ID, {}],
  ])('refuses to update with %s', async (_label, id, body) => {
    expect(await call('PATCH', `/articles/${id}`, body, 'ADMIN')).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
  });

  it.each([
    ['sets', { minimumStock: 20, criticalStock: 0 }],
    ['removes', { minimumStock: null, criticalStock: null }],
    ['sets the strength beside', { strength: '500 mg', form: 'jarabe' }],
    ['removes the strength beside', { strength: null, form: null }],
  ])('%s the stock levels of an article', async (_label, levels) => {
    prisma.medication.findUnique.mockResolvedValueOnce(ROW);
    prisma.medication.update.mockClear();

    expect(
      (await call('PATCH', `/articles/${ID}`, levels, 'INSTRUCTOR'))[0],
    ).toBe(200);
    expect(prisma.medication.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: levels }),
    );
  });

  it('refuses an id that is not a UUID', async () => {
    expect(
      (await call('PATCH', '/articles/nope', { name: 'x' }, 'ADMIN'))[0],
    ).toBe(400);
  });

  it('trims what it stores', async () => {
    prisma.medication.findUnique.mockResolvedValueOnce({
      ...ROW,
      kind: 'SUPPLY',
    });
    prisma.medication.update.mockClear();

    await call(
      'PATCH',
      `/articles/${ID}`,
      { name: '  Spaced  ', activePrinciple: '  Saline ' },
      'ADMIN',
    );

    expect(prisma.medication.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { name: 'Spaced', activePrinciple: 'Saline' },
      }),
    );
  });

  it('answers 404 for an article that is not there', async () => {
    expect(
      await call('PATCH', `/articles/${ID}`, { name: 'Nueva' }, 'INSTRUCTOR'),
    ).toEqual([404, 'ARTICLE_NOT_FOUND']);
  });
});
