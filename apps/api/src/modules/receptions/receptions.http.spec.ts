import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { ConflictException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { ApiErrorCode, apiError } from '../../common/api-error';
import { paginated } from '../../common/paginated';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { ReceptionsService } from './receptions.service';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '00000000-0000-4000-8000-0000000000a1';
const SESSION = '0b6c2a54-1f0e-4a53-8d8e-2a1f9a4c7e11';
const EVENT = '11111111-1111-4111-8111-111111111111';
const WAREHOUSE = '00000000-0000-4000-8000-000000000001';
const ARTICLE = '22222222-2222-4222-8222-222222222222';
const OTHER_ARTICLE = '33333333-3333-4333-8333-333333333333';
const LINE = {
  medicationId: ARTICLE,
  lotNumber: 'L-2040',
  expirationDate: '2040-01-01',
  quantity: 10,
  unitPrice: 100,
};
const VALID = {
  eventId: EVENT,
  warehouseId: WAREHOUSE,
  originType: 'INSTITUTION',
  originName: 'Proveedor Uno',
  documentType: 'INVOICE',
  documentNumber: 'F-100',
  reason: 'PURCHASE',
  lines: [LINE],
};
const VIEW = { id: ID, number: 1, eventId: EVENT, lines: [] };

type Json = Record<string, unknown>;
const without = (body: Json, key: string): Json =>
  Object.fromEntries(Object.entries(body).filter(([name]) => name !== key));
const withLine = (over: Json): Json => ({
  ...VALID,
  lines: [{ ...LINE, ...over }],
});

describe('receptions over HTTP (the service is a double)', () => {
  const service = {
    receive: jest.fn<(...args: unknown[]) => Promise<unknown>>(
      async () => VIEW,
    ),
    list: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () =>
      paginated([], { total: 0, page: 1, pageSize: 20 }),
    ),
    get: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => VIEW),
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
                    // Not the account id: the receiver is the account.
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
      .overrideProvider(ReceptionsService)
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

  it('lets every clinical role receive, list and open, and nobody else', async () => {
    for (const role of ['STUDENT', 'INSTRUCTOR', 'ADMIN']) {
      expect((await call('POST', '/receptions', VALID, role))[0]).toBe(201);
      expect((await call('GET', '/receptions', undefined, role))[0]).toBe(200);
      expect((await call('GET', `/receptions/${ID}`, undefined, role))[0]).toBe(
        200,
      );
    }
    expect((await call('GET', '/receptions', undefined, null))[0]).toBe(401);
    expect((await call('POST', '/receptions', VALID, null))[0]).toBe(401);
    expect((await call('GET', '/receptions', undefined, 'OTHER'))[0]).toBe(403);
    expect((await call('POST', '/receptions', VALID, 'OTHER'))[0]).toBe(403);
  });

  it('records the account that receives, from the session', async () => {
    service.receive.mockClear();

    await call('POST', '/receptions', VALID, 'INSTRUCTOR');

    expect(service.receive).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: EVENT, warehouseId: WAREHOUSE }),
      ID,
    );
  });

  it('answers with the page and its meta', async () => {
    expect(await call('GET', '/receptions?page=2')).toEqual([
      200,
      [],
      { total: 0, page: 1, pageSize: 20 },
    ]);
    expect(service.list).toHaveBeenLastCalledWith(2);
  });

  it.each([
    ['page 0', '?page=0'],
    ['a page that is not a number', '?page=abc'],
    ['a page in exponent form', '?page=1e2'],
    ['an unknown parameter', '?size=5'],
  ])('refuses the list with %s', async (_label, query) => {
    expect((await call('GET', `/receptions${query}`))[0]).toBe(400);
  });

  it('refuses an id that is not a UUID', async () => {
    expect((await call('GET', '/receptions/nope'))[0]).toBe(400);
  });

  it.each([
    [
      'a write without the csrf header',
      { 'x-nina-csrf-protection': undefined },
    ],
    ['a foreign origin', { origin: 'https://evil.example' }],
    ['text/plain', { 'content-type': 'text/plain' }],
    ['no content type', { 'content-type': undefined }],
  ])('refuses %s', async (_label, headers) => {
    service.receive.mockClear();

    expect(
      (await call('POST', '/receptions', VALID, 'ADMIN', headers))[0],
    ).toBe(403);
    expect(service.receive).not.toHaveBeenCalled();
  });

  it.each<[string, Json]>([
    ['no eventId', without(VALID, 'eventId')],
    ['an eventId that is not a UUID', { ...VALID, eventId: 'nope' }],
    ['eventId as null', { ...VALID, eventId: null }],
    ['no warehouseId', without(VALID, 'warehouseId')],
    ['a warehouseId that is not a UUID', { ...VALID, warehouseId: 'bodega' }],
    ['no originType', without(VALID, 'originType')],
    ['an originType that does not exist', { ...VALID, originType: 'MOON' }],
    ['no originName', without(VALID, 'originName')],
    ['a blank originName', { ...VALID, originName: '   ' }],
    [
      'an originName of 121 characters',
      { ...VALID, originName: 'x'.repeat(121) },
    ],
    ['originName as null', { ...VALID, originName: null }],
    ['a blank originRut', { ...VALID, originRut: '  ' }],
    ['an originRut of 21 characters', { ...VALID, originRut: '1'.repeat(21) }],
    ['originRut as null', { ...VALID, originRut: null }],
    ['no documentType', without(VALID, 'documentType')],
    [
      'a documentType that does not exist',
      { ...VALID, documentType: 'LETTER' },
    ],
    ['an invoice without a document number', without(VALID, 'documentNumber')],
    ['a blank document number', { ...VALID, documentNumber: ' ' }],
    [
      'a document number of 31 characters',
      { ...VALID, documentNumber: 'x'.repeat(31) },
    ],
    ['documentNumber as null', { ...VALID, documentNumber: null }],
    ['no reason', without(VALID, 'reason')],
    ['a reason that does not exist', { ...VALID, reason: 'GIFT' }],
    ['no lines', without(VALID, 'lines')],
    ['an empty list of lines', { ...VALID, lines: [] }],
    ['lines that are not a list', { ...VALID, lines: LINE }],
    [
      '51 lines',
      {
        ...VALID,
        lines: Array.from({ length: 51 }, (_, i) => ({
          ...LINE,
          lotNumber: `L${i}`,
        })),
      },
    ],
    ['a line that is not an object', { ...VALID, lines: ['x'] }],
    ['an article that is not a UUID', withLine({ medicationId: 'x' })],
    ['no article', withLine({ medicationId: undefined })],
    ['no lot', withLine({ lotNumber: undefined })],
    ['a blank lot', withLine({ lotNumber: '  ' })],
    ['a lot of 41 characters', withLine({ lotNumber: 'x'.repeat(41) })],
    ['no expiry', withLine({ expirationDate: undefined })],
    ['an expiry that is not a day', withLine({ expirationDate: '2040-02-30' })],
    ['an expiry without padding', withLine({ expirationDate: '2040-2-3' })],
    [
      'an expiry with a time',
      withLine({ expirationDate: '2040-01-01T00:00:00Z' }),
    ],
    ['an expiry as a number', withLine({ expirationDate: 20400101 })],
    ['a quantity of 0', withLine({ quantity: 0 })],
    ['a negative quantity', withLine({ quantity: -1 })],
    ['a fractional quantity', withLine({ quantity: 1.5 })],
    ['a quantity as text', withLine({ quantity: '5' })],
    ['a quantity of 1000001', withLine({ quantity: 1_000_001 })],
    ['a negative price', withLine({ unitPrice: -1 })],
    ['a fractional price', withLine({ unitPrice: 0.5 })],
    ['a price as text', withLine({ unitPrice: '5' })],
    ['a price of 10000001', withLine({ unitPrice: 10_000_001 })],
    ['quantity as null', withLine({ quantity: null })],
    ['an extra field in a line', withLine({ batchId: ID })],
    ['an extra field', { ...VALID, status: 'DONE' }],
    ['a list inside the lines', { ...VALID, lines: [[LINE]] }],
    [
      'a null document number with no document',
      { ...VALID, documentType: 'NONE', documentNumber: null },
    ],
    [
      'a repeated article, lot and expiry',
      { ...VALID, lines: [LINE, { ...LINE }] },
    ],
    [
      'a repeated lot that differs only in spaces',
      { ...VALID, lines: [LINE, { ...LINE, lotNumber: ' L-2040 ' }] },
    ],
  ])('refuses %s', async (_label, body) => {
    service.receive.mockClear();

    expect(
      (await call('POST', '/receptions', body, 'ADMIN')).slice(0, 2),
    ).toEqual([400, 'VALIDATION_FAILED']);
    expect(service.receive).not.toHaveBeenCalled();
  });

  it('accepts the same lot with another expiry or another article, a price of 0, and no document', async () => {
    const accepted: Json[] = [
      { ...VALID, lines: [LINE, { ...LINE, expirationDate: '2041-01-01' }] },
      { ...VALID, lines: [LINE, { ...LINE, medicationId: OTHER_ARTICLE }] },
      { ...VALID, lines: [LINE, { ...LINE, lotNumber: 'L-OTHER' }] },
      withLine({ unitPrice: 0 }),
      withLine({ quantity: 1_000_000, unitPrice: 10_000_000 }),
      { ...without(VALID, 'documentNumber'), documentType: 'NONE' },
      { ...VALID, originRut: '76.123.456-7', originType: 'PATIENT_RETURN' },
    ];
    for (const body of accepted)
      expect((await call('POST', '/receptions', body, 'ADMIN'))[0]).toBe(201);
  });

  it('answers the errors of the service in the envelope', async () => {
    service.receive.mockRejectedValueOnce(
      new ConflictException(
        apiError(ApiErrorCode.RECEPTION_EVENT_MISMATCH, 'Another reception'),
      ),
    );
    service.get.mockRejectedValueOnce(
      new ConflictException(
        apiError(ApiErrorCode.RECEPTION_STOCK_LIMIT, 'Too much stock'),
      ),
    );

    expect(
      (await call('POST', '/receptions', VALID, 'ADMIN')).slice(0, 2),
    ).toEqual([409, 'RECEPTION_EVENT_MISMATCH']);
    expect((await call('GET', `/receptions/${ID}`)).slice(0, 2)).toEqual([
      409,
      'RECEPTION_STOCK_LIMIT',
    ]);
  });
});
