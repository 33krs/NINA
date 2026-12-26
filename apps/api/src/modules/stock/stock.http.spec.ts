import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { paginated } from '../../common/paginated';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { StockService } from './stock.service';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '00000000-0000-4000-8000-0000000000a1';
const VIEW = [{ article: { id: 'a' }, batches: [] }];
const LINE = { id: 'opening', kind: 'OPENING', quantity: 3, balance: 3 };
const META = { total: 1, page: 1, pageSize: 20 };

describe('stock over HTTP (the service is a double)', () => {
  const service = {
    list: jest.fn<() => Promise<unknown>>(async () => VIEW),
    history: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () =>
      paginated([LINE], META),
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

  const call = async (role: string | null, path = '/stock') => {
    const response = await fetch(`${url}${path}`, {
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

  const history = `/stock/${ID}/history`;

  it.each(['ADMIN', 'INSTRUCTOR', 'STUDENT'])(
    'shows %s the history of an article',
    async (role) => {
      expect(await call(role, history)).toEqual([200, [LINE]]);
    },
  );

  it('asks for the article, the filters and the page of the address', async () => {
    service.history.mockClear();
    const query = `warehouseId=${ID}&lotNumber=%20L-1%20&from=2026-01-01&to=2026-01-31&page=2`;

    await call('STUDENT', `${history}?${query}`);

    expect(service.history).toHaveBeenCalledWith(ID, {
      warehouseId: ID,
      lotNumber: 'L-1',
      from: '2026-01-01',
      to: '2026-01-31',
      page: 2,
    });
  });

  it.each([
    ['an article that is not a UUID', '/stock/abc/history'],
    ['a warehouse that is not a UUID', `${history}?warehouseId=abc`],
    ['an empty lot', `${history}?lotNumber=%20`],
    [
      'a lot longer than a lot can be',
      `${history}?lotNumber=${'x'.repeat(41)}`,
    ],
    ['a day that does not exist', `${history}?from=2026-02-30`],
    ['a year out of range', `${history}?to=9999-12-31`],
    ['a page that is not one', `${history}?page=0`],
    ['an unknown filter', `${history}?patientId=${ID}`],
  ])('refuses %s', async (_label, path) => {
    service.history.mockClear();

    expect((await call('STUDENT', path))[0]).toBe(400);
    expect(service.history).not.toHaveBeenCalled();
  });

  it('refuses the history to nobody signed in and to another role', async () => {
    service.history.mockClear();

    expect((await call(null, history))[0]).toBe(401);
    expect((await call('OTHER', history))[0]).toBe(403);
    expect(service.history).not.toHaveBeenCalled();
  });
});
