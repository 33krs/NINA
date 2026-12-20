import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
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

/** The real application module: the catalog needs no database. */
describe('GET /diagnoses over HTTP', () => {
  const prisma = { encounter: { findMany: jest.fn() } };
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

  afterAll(async () => app?.close());

  const search = async (query: string, role?: string) => {
    const response = await fetch(`${url}/diagnoses${query}`, {
      headers: role ? { cookie: `__Host-nina-access=${token(role)}` } : {},
    });
    return {
      status: response.status,
      body: (await response.json()) as {
        data?: Array<{ code: string; name: string }>;
        error?: { code: string };
      },
    };
  };

  it('answers 401 without a session', async () => {
    expect((await search('?search=e11')).status).toBe(401);
  });

  it.each(ROLES)(
    'lets %s search the catalog inside the envelope',
    async (role) => {
      const result = await search('?search=e11', role);

      expect(result.status).toBe(200);
      expect(result.body.data).toEqual(
        expect.arrayContaining([
          { code: 'E11.9', name: expect.stringContaining('Diabetes') },
        ]),
      );
      expect(prisma.encounter.findMany).not.toHaveBeenCalled();
    },
  );

  it('answers the first 20 when there is no search', async () => {
    const result = await search('', 'STUDENT');

    expect(result.status).toBe(200);
    expect(result.body.data).toHaveLength(20);
  });

  it('answers an empty list when nothing matches', async () => {
    expect(await search('?search=zzzz', 'STUDENT')).toEqual({
      status: 200,
      body: { data: [] },
    });
  });

  it.each([
    ['a search of more than 100 characters', `?search=${'a'.repeat(101)}`],
    ['a parameter the route does not know', '?search=e11&page=2'],
    ['a repeated search', '?search=e11&search=i10'],
  ])('refuses %s with 400', async (_name, query) => {
    const result = await search(query, 'STUDENT');

    expect(result.status).toBe(400);
    expect(result.body.error?.code).toBe('VALIDATION_FAILED');
  });
});
