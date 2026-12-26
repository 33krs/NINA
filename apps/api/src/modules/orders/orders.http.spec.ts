import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { URLSearchParams } from 'node:url';
import { AppModule } from '../../app.module';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { OrdersService } from './orders.service';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '00000000-0000-4000-8000-0000000000a1';
const SESSION = '0b6c2a54-1f0e-4a53-8d8e-2a1f9a4c7e11';
const EVENT = '11111111-1111-4111-8111-111111111111';
const WAREHOUSE = '00000000-0000-4000-8000-000000000001';
const LINE = {
  medicationId: '22222222-2222-4222-8222-222222222222',
  quantity: 10,
};
const CONTENT = {
  reason: 'MONTHLY',
  warehouseId: WAREHOUSE,
  articleKind: 'MEDICATION',
  priority: 'NORMAL',
  lines: [LINE],
};
const ORDER = { eventId: EVENT, ...CONTENT };
const REPLACEMENT = { version: 1, ...CONTENT };
const SUBMISSION = { version: 1 };
const ANNULMENT = { version: 1, reason: 'TYPING_ERROR' };
const LOT = {
  medicationId: LINE.medicationId,
  lotNumber: 'L1',
  expirationDate: '2030-01-31',
  quantity: 10,
  unitPrice: 120,
};
const DISPATCH = { version: 2, lines: [LOT] };
const REJECTION = { version: 2, reason: 'Out of stock' };
const RECEPTION = {
  version: 3,
  documentType: 'DISPATCH_GUIDE',
  documentNumber: 'G-1',
  reason: 'PURCHASE',
};
const VIEW = { id: ID, number: 1, version: 1, lines: [] };

type Json = Record<string, unknown>;
const without = (body: Json, key: string): Json =>
  Object.fromEntries(Object.entries(body).filter(([name]) => name !== key));
const lines = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    medicationId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    quantity: 1,
  }));

/** Every write: its method, path, a body it takes and its service method. */
const WRITES = [
  ['POST', '/orders', ORDER, 'create'],
  ['PUT', `/orders/${ID}`, REPLACEMENT, 'replace'],
  ['POST', `/orders/${ID}/submission`, SUBMISSION, 'submit'],
  ['POST', `/orders/${ID}/annulment`, ANNULMENT, 'annul'],
  ['POST', `/orders/${ID}/reception`, RECEPTION, 'receive'],
] as const;

/** The writes of the central warehouse, played by instructors. */
const SUPPLIER_WRITES = [
  ['POST', `/orders/${ID}/dispatch`, DISPATCH, 'dispatch'],
  ['POST', `/orders/${ID}/rejection`, REJECTION, 'reject'],
] as const;

const lots = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    ...LOT,
    lotNumber: `L${index}`,
  }));

/** What each change of the supply refuses, besides its version. */
const BAD_SUPPLY: [string, string, Json][] = [
  ['dispatch', 'no version', without(DISPATCH, 'version')],
  ['rejection', 'no version', without(REJECTION, 'version')],
  ['dispatch', 'no lines', { version: 2 }],
  ['dispatch', 'an empty list of lines', { version: 2, lines: [] }],
  ['dispatch', '401 lots', { version: 2, lines: lots(401) }],
  ['dispatch', 'a lot twice', { version: 2, lines: [LOT, LOT] }],
  [
    'dispatch',
    'a blank lot',
    { version: 2, lines: [{ ...LOT, lotNumber: ' ' }] },
  ],
  [
    'dispatch',
    'an expiry that is not a day',
    { version: 2, lines: [{ ...LOT, expirationDate: '2030-02-30' }] },
  ],
  [
    'dispatch',
    'a quantity of 0',
    { version: 2, lines: [{ ...LOT, quantity: 0 }] },
  ],
  [
    'dispatch',
    'half a peso',
    { version: 2, lines: [{ ...LOT, unitPrice: 0.5 }] },
  ],
  [
    'dispatch',
    'a line without price',
    { version: 2, lines: [without(LOT, 'unitPrice')] },
  ],
  ['rejection', 'no reason', { version: 2 }],
  ['rejection', 'a blank reason', { version: 2, reason: '  ' }],
  [
    'rejection',
    'a reason of 501 characters',
    { version: 2, reason: 'x'.repeat(501) },
  ],
  ['reception', 'no document type', without(RECEPTION, 'documentType')],
  ['reception', 'no document number', without(RECEPTION, 'documentNumber')],
  ['reception', 'no reason', without(RECEPTION, 'reason')],
  ['reception', 'an unknown reason', { ...RECEPTION, reason: 'X' }],
  ['reception', 'its own lines', { ...RECEPTION, lines: [LOT] }],
  ['reception', 'a warehouse', { ...RECEPTION, warehouseId: WAREHOUSE }],
];

/** What is wrong with the content of an order, to create it or replace it. */
const BAD_CONTENT: [string, (body: Json) => Json][] = [
  ['no reason', (body) => without(body, 'reason')],
  ['an unknown reason', (body) => ({ ...body, reason: 'X' })],
  ['no warehouse', (body) => without(body, 'warehouseId')],
  ['a warehouse that is not an id', (body) => ({ ...body, warehouseId: 'x' })],
  ['no article type', (body) => without(body, 'articleKind')],
  ['an unknown article type', (body) => ({ ...body, articleKind: 'X' })],
  ['no priority', (body) => without(body, 'priority')],
  ['an unknown priority', (body) => ({ ...body, priority: 'X' })],
  ['a blank note', (body) => ({ ...body, note: '  ' })],
  ['a null note', (body) => ({ ...body, note: null })],
  ['a note of 501 characters', (body) => ({ ...body, note: 'x'.repeat(501) })],
  ['no lines', (body) => without(body, 'lines')],
  ['an empty list of lines', (body) => ({ ...body, lines: [] })],
  ['201 lines', (body) => ({ ...body, lines: lines(201) })],
  ['an article twice', (body) => ({ ...body, lines: [LINE, LINE] })],
  ['a list inside the lines', (body) => ({ ...body, lines: [[LINE]] })],
  ['a line without article', (body) => ({ ...body, lines: [{ quantity: 1 }] })],
  [
    'a quantity of 0',
    (body) => ({ ...body, lines: [{ ...LINE, quantity: 0 }] }),
  ],
  ['half a unit', (body) => ({ ...body, lines: [{ ...LINE, quantity: 1.5 }] })],
  [
    'a quantity as text',
    (body) => ({ ...body, lines: [{ ...LINE, quantity: '3' }] }),
  ],
  [
    'a million and one units',
    (body) => ({ ...body, lines: [{ ...LINE, quantity: 1_000_001 }] }),
  ],
  ['a status', (body) => ({ ...body, status: 'AWAITING_DISPATCH' })],
  ['a number', (body) => ({ ...body, number: 7 })],
];

/** What is wrong with the version a change names. */
const BAD_VERSION: [string, (body: Json) => Json][] = [
  ['no version', (body) => without(body, 'version')],
  ['version 0', (body) => ({ ...body, version: 0 })],
  ['half a version', (body) => ({ ...body, version: 1.5 })],
  ['a version as text', (body) => ({ ...body, version: '1' })],
  [
    'a version past the column',
    (body) => ({ ...body, version: 3_000_000_000 }),
  ],
];

describe('orders over HTTP (the service is a double)', () => {
  const double = () =>
    jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => VIEW);
  const service = {
    create: double(),
    get: double(),
    replace: double(),
    submit: double(),
    annul: double(),
    dispatch: double(),
    reject: double(),
    receive: double(),
    list: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () =>
      paginated([], { total: 0, page: 1, pageSize: 20 }),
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
                    // Not the account id: the responsible is the account.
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
      .overrideProvider(OrdersService)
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
  ) => {
    const response = await fetch(`${url}${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        ...(role ? { cookie: `__Host-nina-access=t.${role}.x` } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const json = (await response.json()) as {
      data?: unknown;
      meta?: unknown;
      error?: { code: string };
    };
    return [response.status, json.error?.code ?? json.data, json.meta] as const;
  };

  const refuses = async (
    method: string,
    path: string,
    body: object,
    name: keyof typeof service,
  ) => {
    service[name].mockClear();
    const [status, code] = await call(method, path, body);
    expect([status, code]).toEqual([400, 'VALIDATION_FAILED']);
    expect(service[name]).not.toHaveBeenCalled();
  };

  it('lets every clinical role read and change orders, and nobody else', async () => {
    const reads = ['/orders', `/orders/${ID}`];
    for (const role of ['STUDENT', 'INSTRUCTOR', 'ADMIN']) {
      for (const [method, path, body] of WRITES)
        expect((await call(method, path, body, role))[0]).toBeLessThan(300);
      for (const path of reads)
        expect((await call('GET', path, undefined, role))[0]).toBe(200);
    }
    for (const [role, status] of [
      [null, 401],
      ['OTHER', 403],
    ] as const) {
      for (const [method, path, body] of WRITES)
        expect((await call(method, path, body, role))[0]).toBe(status);
      for (const path of reads)
        expect((await call('GET', path, undefined, role))[0]).toBe(status);
    }
  });

  it('hands every change its order and request, and who makes it', async () => {
    for (const [method, path, body, name] of WRITES) {
      service[name].mockClear();
      await call(method, path, body);
      expect(service[name].mock.calls).toEqual([
        {
          create: [body, ID],
          replace: [ID, body],
          submit: [ID, body, ID],
          annul: [ID, body, ID],
          receive: [ID, body, ID],
        }[name],
      ]);
    }
  });

  it('trims the notes and takes 200 lines', async () => {
    service.create.mockClear();
    service.annul.mockClear();
    const many = lines(200);
    await call('POST', '/orders', { ...ORDER, note: '  x  ', lines: many });
    await call('POST', `/orders/${ID}/annulment`, {
      ...ANNULMENT,
      note: '  y  ',
    });
    expect(service.create).toHaveBeenCalledWith(
      { ...ORDER, note: 'x', lines: many },
      ID,
    );
    expect(service.annul).toHaveBeenCalledWith(
      ID,
      { ...ANNULMENT, note: 'y' },
      ID,
    );
  });

  it.each(BAD_CONTENT)('refuses to create with %s', async (_, spoil) => {
    await refuses('POST', '/orders', spoil(ORDER), 'create');
  });

  it.each(BAD_CONTENT)('refuses to replace with %s', async (_, spoil) => {
    await refuses('PUT', `/orders/${ID}`, spoil(REPLACEMENT), 'replace');
  });

  it.each<[string, Json]>([
    ['no eventId', without(ORDER, 'eventId')],
    ['an eventId that is not one', { ...ORDER, eventId: 'x' }],
    ['a version', { ...ORDER, version: 1 }],
  ])('refuses to create with %s', async (_, body) => {
    await refuses('POST', '/orders', body, 'create');
  });

  it.each(BAD_VERSION)('refuses every change with %s', async (_, spoil) => {
    for (const [method, path, body, name] of WRITES.slice(1))
      await refuses(method, path, spoil(body), name);
  });

  it.each<[string, Json]>([
    ['no reason', without(ANNULMENT, 'reason')],
    ['an unknown reason', { ...ANNULMENT, reason: 'MONTHLY' }],
    ['a blank note', { ...ANNULMENT, note: ' ' }],
    ['a note of 501 characters', { ...ANNULMENT, note: 'x'.repeat(501) }],
    ['another field', { ...ANNULMENT, annulledById: ID }],
  ])('refuses to annul with %s', async (_, body) => {
    await refuses('POST', `/orders/${ID}/annulment`, body, 'annul');
  });

  it('refuses an id that is not one', async () => {
    for (const [method, path, body] of WRITES.slice(1))
      expect((await call(method, path.replace(ID, 'x'), body))[0]).toBe(400);
    expect((await call('GET', '/orders/x'))[0]).toBe(400);
  });

  it('lets only an instructor or an admin dispatch or reject', async () => {
    for (const [method, path, body, name] of SUPPLIER_WRITES) {
      service[name].mockClear();
      expect((await call(method, path, body, null))[0]).toBe(401);
      expect((await call(method, path, body, 'STUDENT'))[0]).toBe(403);
      expect(service[name]).not.toHaveBeenCalled();
      for (const role of ['INSTRUCTOR', 'ADMIN'])
        expect((await call(method, path, body, role))[0]).toBe(201);
      expect(service[name]).toHaveBeenLastCalledWith(ID, body, ID);
    }
  });

  it.each(BAD_SUPPLY)('refuses a %s with %s', async (change, _what, body) => {
    const name = (
      {
        dispatch: 'dispatch',
        rejection: 'reject',
        reception: 'receive',
      } as const
    )[change as 'dispatch' | 'rejection' | 'reception'];
    service[name].mockClear();
    expect(
      (await call('POST', `/orders/${ID}/${change}`, body, 'INSTRUCTOR'))[0],
    ).toBe(400);
    expect(service[name]).not.toHaveBeenCalled();
  });

  it('takes 400 lots and a reception without a document', async () => {
    expect(
      (
        await call(
          'POST',
          `/orders/${ID}/dispatch`,
          { version: 2, lines: lots(400) },
          'ADMIN',
        )
      )[0],
    ).toBe(201);
    expect(
      (
        await call('POST', `/orders/${ID}/reception`, {
          version: 3,
          documentType: 'NONE',
          reason: 'OTHER',
        })
      )[0],
    ).toBe(201);
  });

  it('hands the filters to the list and answers its page', async () => {
    service.list.mockClear();
    const query = {
      status: 'NEW',
      reason: 'OTHER',
      from: '2026-12-01',
      to: '2026-12-31',
      page: '2',
    };
    expect(
      await call('GET', `/orders?${new URLSearchParams(query).toString()}`),
    ).toEqual([200, [], { total: 0, page: 1, pageSize: 20 }]);
    expect(service.list).toHaveBeenCalledWith({ ...query, page: 2 });
  });

  it.each([
    'status=SENT',
    'reason=X',
    'from=2026-13-01',
    'to=0001-01-01',
    'from=',
    'page=0',
    'page=1e2',
    'responsible=x',
  ])('refuses the list query %s', async (query) => {
    service.list.mockClear();
    expect((await call('GET', `/orders?${query}`))[0]).toBe(400);
    expect(service.list).not.toHaveBeenCalled();
  });
});
