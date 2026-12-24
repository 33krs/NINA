import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { ConflictException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { URLSearchParams } from 'node:url';
import { AppModule } from '../../app.module';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { MovementsService } from './movements.service';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '00000000-0000-4000-8000-0000000000a1';
const SESSION = '0b6c2a54-1f0e-4a53-8d8e-2a1f9a4c7e11';
const EVENT = '11111111-1111-4111-8111-111111111111';
const ORIGIN_WAREHOUSE = '00000000-0000-4000-8000-000000000001';
const DESTINATION = '00000000-0000-4000-8000-000000000002';
const LINE = {
  batchId: '22222222-2222-4222-8222-222222222222',
  quantity: 10,
};
const OTHER_LINE = {
  batchId: '33333333-3333-4333-8333-333333333333',
  quantity: 1,
};
const WASTE = {
  eventId: EVENT,
  type: 'WASTE',
  reason: 'LOST',
  originWarehouseId: ORIGIN_WAREHOUSE,
  lines: [LINE],
};
const TRANSFER = {
  eventId: EVENT,
  type: 'TRANSFER',
  originWarehouseId: ORIGIN_WAREHOUSE,
  destinationWarehouseId: DESTINATION,
  lines: [LINE],
};
const LOAN = {
  eventId: EVENT,
  type: 'LOAN',
  originWarehouseId: ORIGIN_WAREHOUSE,
  destinationName: 'CESFAM Uno',
  lines: [LINE],
};
const UNIT = { ...LOAN, type: 'INTERNAL_UNIT', reason: 'REGULAR' };
const VIEW = { id: ID, number: 1, eventId: EVENT, lines: [] };

type Json = Record<string, unknown>;
const without = (body: Json, key: string): Json =>
  Object.fromEntries(Object.entries(body).filter(([name]) => name !== key));
const withLine = (over: Json): Json => ({
  ...WASTE,
  lines: [{ ...LINE, ...over }],
});

describe('movements over HTTP (the service is a double)', () => {
  const service = {
    record: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => VIEW),
    list: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () =>
      paginated([], { total: 0, page: 1, pageSize: 20 }),
    ),
    get: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => VIEW),
    annul: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => VIEW),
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
                    // Not the account id: the recorder is the account.
                    sessionId: SESSION,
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
      .overrideProvider(MovementsService)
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
      meta?: unknown;
      error?: { code: string };
    };
    return [response.status, json.error?.code ?? json.data, json.meta] as const;
  };

  it('lets every clinical role record, list and open, and nobody else', async () => {
    for (const role of ['STUDENT', 'INSTRUCTOR', 'ADMIN']) {
      expect((await call('POST', '/movements', WASTE, role))[0]).toBe(201);
      expect((await call('GET', '/movements', undefined, role))[0]).toBe(200);
      expect((await call('GET', `/movements/${ID}`, undefined, role))[0]).toBe(
        200,
      );
    }
    for (const [role, status] of [
      [null, 401],
      ['OTHER', 403],
    ] as const) {
      expect((await call('POST', '/movements', WASTE, role))[0]).toBe(status);
      expect((await call('GET', '/movements', undefined, role))[0]).toBe(
        status,
      );
      expect((await call('GET', `/movements/${ID}`, undefined, role))[0]).toBe(
        status,
      );
    }
  });

  describe('annulling', () => {
    const path = `/movements/${ID}/annulment`;

    it('is for administrators and instructors only', async () => {
      for (const role of ['ADMIN', 'INSTRUCTOR'])
        expect((await call('POST', path, { reason: 'x' }, role))[0]).toBe(201);
      service.annul.mockClear();
      for (const [role, status] of [
        ['STUDENT', 403],
        ['OTHER', 403],
        [null, 401],
      ] as const)
        expect((await call('POST', path, { reason: 'x' }, role))[0]).toBe(
          status,
        );
      expect(service.annul).not.toHaveBeenCalled();
    });

    it('hands over the movement, the trimmed reason and the account', async () => {
      service.annul.mockClear();
      await call('POST', path, { reason: '  Error  ' }, 'INSTRUCTOR');
      expect(service.annul).toHaveBeenCalledWith(ID, { reason: 'Error' }, ID);
    });

    it.each<[string, object]>([
      ['no body', {}],
      ['a blank reason', { reason: '  ' }],
      ['a null reason', { reason: null }],
      ['a number', { reason: 7 }],
      ['a list', { reason: ['x'] }],
      ['501 characters', { reason: 'x'.repeat(501) }],
      ['half an emoji', { reason: 'a\ud83d' }],
      ['another field', { reason: 'x', annulledById: ID }],
    ])('refuses %s', async (_, body) => {
      service.annul.mockClear();
      const [status, code] = await call('POST', path, body, 'ADMIN');
      expect([status, code]).toEqual([400, 'VALIDATION_FAILED']);
      expect(service.annul).not.toHaveBeenCalled();
    });

    it('takes 500 characters and refuses an id that is not one', async () => {
      expect(
        (await call('POST', path, { reason: 'x'.repeat(500) }, 'ADMIN'))[0],
      ).toBe(201);
      expect(
        (
          await call('POST', '/movements/x/annulment', { reason: 'x' }, 'ADMIN')
        )[0],
      ).toBe(400);
    });
  });

  it('records the account of the session', async () => {
    service.record.mockClear();
    await call('POST', '/movements', WASTE, 'INSTRUCTOR');
    expect(service.record).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: EVENT, type: 'WASTE' }),
      ID,
    );
  });

  it('passes the filters of the list', async () => {
    const query = {
      type: 'TRANSFER',
      originWarehouseId: ORIGIN_WAREHOUSE,
      destinationWarehouseId: DESTINATION,
      medicationId: LINE.batchId,
      from: '2026-01-01',
      to: '2026-12-31',
    };
    expect(
      await call(
        'GET',
        `/movements?page=2&${new URLSearchParams(query).toString()}`,
      ),
    ).toEqual([200, [], { total: 0, page: 1, pageSize: 20 }]);
    expect(service.list).toHaveBeenLastCalledWith({ page: 2, ...query });
    expect((await call('GET', '/movements'))[0]).toBe(200);
  });

  it.each([
    ['page 0', 'page=0'],
    ['a page in exponent form', 'page=1e2'],
    ['a type that does not exist', 'type=GIFT'],
    ['an origin that is not a UUID', 'originWarehouseId=x'],
    ['a destination that is not a UUID', 'destinationWarehouseId=x'],
    ['an article that is not a UUID', 'medicationId=x'],
    ['a first day that is not one', 'from=2026-02-30'],
    ['a last day with a time', 'to=2026-01-01T00:00:00Z'],
    ['a last day the next of which has five digits', 'to=9999-12-31'],
    ['a first day of year 0', 'from=0000-01-01'],
    ['an empty type', 'type='],
    ['a repeated filter', 'type=WASTE&type=LOAN'],
    ['an unknown parameter', 'size=5'],
  ])('refuses the list with %s', async (_label, query) => {
    expect((await call('GET', `/movements?${query}`))[0]).toBe(400);
  });

  it('refuses an id that is not a UUID', async () => {
    expect((await call('GET', '/movements/nope'))[0]).toBe(400);
  });

  it.each([
    [
      'a write without the csrf header',
      { 'x-nina-csrf-protection': undefined },
    ],
    ['a foreign origin', { origin: 'https://evil.example' }],
    ['text/plain', { 'content-type': 'text/plain' }],
  ])('refuses %s', async (_label, headers) => {
    service.record.mockClear();
    expect((await call('POST', '/movements', WASTE, 'ADMIN', headers))[0]).toBe(
      403,
    );
    expect(service.record).not.toHaveBeenCalled();
  });

  it.each<[string, Json]>([
    ['no eventId', without(WASTE, 'eventId')],
    ['an eventId that is not a UUID', { ...WASTE, eventId: 'nope' }],
    ['no type', without(WASTE, 'type')],
    ['a type that does not exist', { ...WASTE, type: 'GIFT' }],
    ['a type every object has', { ...WASTE, type: 'constructor' }],
    ['no origin', without(WASTE, 'originWarehouseId')],
    ['an origin that is not a UUID', { ...WASTE, originWarehouseId: 'x' }],
    ['a waste without a reason', without(WASTE, 'reason')],
    ['a waste with a reason of a unit', { ...WASTE, reason: 'REGULAR' }],
    ['a waste with a null reason', { ...WASTE, reason: null }],
    ['a unit without a reason', without(UNIT, 'reason')],
    ['a unit with a reason of a waste', { ...UNIT, reason: 'EXPIRED' }],
    ['a loan with a reason', { ...LOAN, reason: 'OTHER' }],
    ['a loan with a null reason', { ...LOAN, reason: null }],
    ['a transfer with a reason', { ...TRANSFER, reason: 'OTHER' }],
    [
      'a transfer without a destination',
      without(TRANSFER, 'destinationWarehouseId'),
    ],
    [
      'a transfer to a warehouse that is not a UUID',
      { ...TRANSFER, destinationWarehouseId: 'x' },
    ],
    [
      'a transfer to its own warehouse',
      { ...TRANSFER, destinationWarehouseId: ORIGIN_WAREHOUSE },
    ],
    ['a transfer with a name', { ...TRANSFER, destinationName: 'Unidad' }],
    [
      'a waste with a destination',
      { ...WASTE, destinationWarehouseId: DESTINATION },
    ],
    ['a waste with a name', { ...WASTE, destinationName: 'Unidad' }],
    [
      'a loan with a warehouse',
      { ...LOAN, destinationWarehouseId: DESTINATION },
    ],
    ['a loan without a name', without(LOAN, 'destinationName')],
    ['a loan with a blank name', { ...LOAN, destinationName: '  ' }],
    ['a loan with a null name', { ...LOAN, destinationName: null }],
    ['a name of 121 characters', { ...LOAN, destinationName: 'x'.repeat(121) }],
    ['a blank note', { ...WASTE, note: '  ' }],
    ['a null note', { ...WASTE, note: null }],
    ['a note with half an emoji', { ...WASTE, note: 'a\ud83d' }],
    ['a note of 501 characters', { ...WASTE, note: 'x'.repeat(501) }],
    ['no lines', without(WASTE, 'lines')],
    ['an empty list of lines', { ...WASTE, lines: [] }],
    ['lines that are not a list', { ...WASTE, lines: LINE }],
    ['a list inside the lines', { ...WASTE, lines: [[LINE]] }],
    [
      '51 lines',
      {
        ...WASTE,
        lines: Array.from({ length: 51 }, (_, i) => ({
          quantity: 1,
          batchId: `22222222-2222-4222-8222-${String(i).padStart(12, '0')}`,
        })),
      },
    ],
    ['a repeated lot', { ...WASTE, lines: [LINE, { ...LINE, quantity: 1 }] }],
    ['a lot that is not a UUID', withLine({ batchId: 'x' })],
    ['a quantity of 0', withLine({ quantity: 0 })],
    ['a fractional quantity', withLine({ quantity: 1.5 })],
    ['a quantity as text', withLine({ quantity: '5' })],
    ['a quantity of 1000001', withLine({ quantity: 1_000_001 })],
    ['an extra field in a line', withLine({ medicationId: ID })],
    ['an extra field', { ...WASTE, number: 7 }],
  ])('refuses %s', async (_label, body) => {
    service.record.mockClear();
    expect(
      (await call('POST', '/movements', body, 'ADMIN')).slice(0, 2),
    ).toEqual([400, 'VALIDATION_FAILED']);
    expect(service.record).not.toHaveBeenCalled();
  });

  it('accepts what each type needs', async () => {
    const accepted: Json[] = [
      { ...WASTE, note: 'x'.repeat(500), lines: [LINE, OTHER_LINE] },
      ...['EXPIRED', 'DAMAGED', 'LOST', 'STOCK_ADJUSTMENT', 'OTHER'].map(
        (reason) => ({ ...WASTE, reason }),
      ),
      ...['EXCHANGE', 'DEMONSTRATION', 'REGULAR', 'OTHER', 'SWAP'].map(
        (reason) => ({ ...UNIT, reason }),
      ),
      TRANSFER,
      LOAN,
      { ...LOAN, type: 'LOAN_RETURN' },
      { ...LOAN, type: 'DONATION', destinationName: 'x'.repeat(120) },
      withLine({ quantity: 1_000_000 }),
    ];
    for (const body of accepted)
      expect((await call('POST', '/movements', body))[0]).toBe(201);
  });

  it('answers the errors of the service in the envelope', async () => {
    for (const code of [
      ApiErrorCode.MOVEMENT_EVENT_MISMATCH,
      ApiErrorCode.MOVEMENT_STOCK_SHORT,
      ApiErrorCode.MOVEMENT_STOCK_RESERVED,
      ApiErrorCode.MOVEMENT_STOCK_LIMIT,
    ]) {
      service.record.mockRejectedValueOnce(
        new ConflictException(apiError(code, 'Refused')),
      );
      expect((await call('POST', '/movements', WASTE)).slice(0, 2)).toEqual([
        409,
        code,
      ]);
    }
  });
});
