import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { StockService } from './stock.service';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '00000000-0000-4000-8000-0000000000a1';
const VIEW = [{ article: { id: 'a' }, batches: [] }];

describe('stock over HTTP (the service is a double)', () => {
  const service = {
    list: jest.fn<() => Promise<unknown>>(async () => VIEW),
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
      .useValue({})
      .overrideProvider(StockService)
      .useValue(service)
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

  const call = async (role: string | null) => {
    const response = await fetch(`${url}/stock`, {
      headers: {
        origin: ORIGIN,
        ...(role ? { cookie: `__Host-nina-access=t.${role}.x` } : {}),
      },
    });
    const json = (await response.json()) as {
      data?: unknown;
      error?: { code: string };
    };
    return [response.status, json.error?.code ?? json.data];
  };

  it.each(['ADMIN', 'INSTRUCTOR', 'STUDENT'])(
    'shows %s the stock',
    async (role) => {
      expect(await call(role)).toEqual([200, VIEW]);
    },
  );

  it.each([
    ['nobody signed in', null, 401],
    ['another role', 'OTHER', 403],
  ])('refuses %s', async (_label, role, status) => {
    service.list.mockClear();

    expect((await call(role))[0]).toBe(status);
    expect(service.list).not.toHaveBeenCalled();
  });
});
