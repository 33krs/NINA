import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from './browser-request-policy';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ROLES = ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const;
const ACCOUNT = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const token = (role: string) => `${role.toLowerCase()}.access.token`;

/** The real application module with a session verifier that knows one account per role. */
describe('GET /auth/me', () => {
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
                      id: ACCOUNT,
                      username: role.toLowerCase(),
                      role,
                      authVersion: 7,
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
      .useValue({})
      .overrideProvider('APPOINTMENT_REDIS')
      .useValue({ isOpen: false })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterAll(async () => app?.close());

  const me = async (cookie?: string) => {
    const response = await fetch(`${url}/auth/me`, {
      headers: cookie ? { cookie } : {},
    });
    return {
      status: response.status,
      cacheControl: response.headers.get('cache-control'),
      body: (await response.json()) as Record<string, unknown>,
    };
  };

  it('answers 401 without a session', async () => {
    const result = await me();

    expect(result.status).toBe(401);
    expect(result.body).not.toHaveProperty('data');
    expect(result.body.error).toMatchObject({ statusCode: 401 });
  });

  it('answers 401 for a session the verifier does not accept', async () => {
    const result = await me('__Host-nina-access=forged.token');

    expect(result.status).toBe(401);
    expect(result.body).not.toHaveProperty('data');
  });

  it.each(ROLES)(
    'returns only the id, username and role of a %s session, uncached',
    async (role) => {
      const result = await me(`__Host-nina-access=${token(role)}`);

      expect(result.status).toBe(200);
      expect(result.body).toEqual({
        data: { id: ACCOUNT, username: role.toLowerCase(), role },
      });
      expect(result.cacheControl).toBe('no-store');
    },
  );
});
