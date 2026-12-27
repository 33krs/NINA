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
  name: 'Ana Soto',
  profession: 'NURSE',
  specialty: null,
  isActive: true,
};

describe('professionals over HTTP (dependency doubles)', () => {
  const prisma = {
    professional: {
      findMany: jest.fn(async () => [
        { ...ROW, name: 'Zoe' },
        { ...ROW, name: 'Ángela', isActive: false },
        ROW,
      ]),
      create: jest.fn<(args: object) => Promise<typeof ROW>>(async () => ROW),
      update: jest.fn<(args: object) => Promise<typeof ROW>>(async () => ROW),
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

  it('lists them all by name, inactive ones too, for every clinical role and nobody else', async () => {
    for (const role of ['STUDENT', 'INSTRUCTOR', 'ADMIN']) {
      const [status, data] = await call(
        'GET',
        '/professionals',
        undefined,
        role,
      );
      expect(status).toBe(200);
      expect((data as { name: string }[]).map(({ name }) => name)).toEqual([
        'Ana Soto',
        'Ángela',
        'Zoe',
      ]);
    }
    expect((await call('GET', '/professionals', undefined, null))[0]).toBe(401);
  });

  it('lets only an admin or an instructor write', async () => {
    const body = { name: ' Ana Soto ', profession: 'NURSE', specialty: ' ' };

    expect((await call('POST', '/professionals', body))[0]).toBe(403);
    expect(
      (await call('PATCH', `/professionals/${ID}`, { isActive: false }))[0],
    ).toBe(403);
    expect(prisma.professional.create).not.toHaveBeenCalled();
    expect(prisma.professional.update).not.toHaveBeenCalled();
    for (const role of ['INSTRUCTOR', 'ADMIN'])
      expect((await call('POST', '/professionals', body, role))[0]).toBe(201);
    expect(prisma.professional.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { name: 'Ana Soto', profession: 'NURSE', specialty: null },
      }),
    );
  });

  it('changes only what is sent, and clears the specialty', async () => {
    for (const [body, data] of [
      [{ isActive: false }, { isActive: false }],
      [{ specialty: null }, { specialty: null }],
      [
        { name: 'Eva', specialty: 'Pediatría' },
        { name: 'Eva', specialty: 'Pediatría' },
      ],
    ]) {
      expect(
        (await call('PATCH', `/professionals/${ID}`, body, 'INSTRUCTOR'))[0],
      ).toBe(200);
      expect(prisma.professional.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ where: { id: ID }, data }),
      );
    }
  });

  it.each([
    ['POST', { profession: 'NURSE' }],
    ['POST', { name: '  ', profession: 'NURSE' }],
    ['POST', { name: 'x'.repeat(101), profession: 'NURSE' }],
    ['POST', { name: 'Ana', profession: 'WIZARD' }],
    ['POST', { name: 'Ana' }],
    ['POST', { name: 'Ana', profession: 'NURSE', isActive: false }],
    ['PATCH', { name: null }],
    ['PATCH', { profession: null }],
    ['PATCH', { isActive: 'no' }],
  ])('refuses %s %j', async (method, body) => {
    const path = method === 'POST' ? '/professionals' : `/professionals/${ID}`;
    expect(await call(method, path, body, 'ADMIN')).toEqual([
      400,
      'VALIDATION_FAILED',
    ]);
  });

  it('answers 404 for one that does not exist', async () => {
    prisma.professional.update.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('missing', {
        code: 'P2025',
        clientVersion: 'test',
      }),
    );
    expect(
      await call('PATCH', `/professionals/${ID}`, { name: 'Eva' }, 'ADMIN'),
    ).toEqual([404, 'PROFESSIONAL_NOT_FOUND']);
  });
});
