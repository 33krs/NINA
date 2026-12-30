import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { plainToInstance } from 'class-transformer';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { PHARMACY_REDIS } from '../pharmacy/pharmacy-lock.service';
import { DispatchDto } from './dispatch.dto';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '00000000-0000-4000-8000-000000000001';
const PATH = `/patients/${ID}/prescriptions/${ID}/dispatches`;
const LOT = { batchId: ID, quantity: 1 };
const ITEM = { itemId: ID, lots: [LOT] };
const BODY = { eventId: ID, warehouseId: ID, items: [ITEM] };

describe('POST a dispatch over HTTP (dependency doubles)', () => {
  const prisma = {
    patient: { findUnique: jest.fn(async () => ({ id: ID })) },
    prescription: { count: jest.fn(async () => 1) },
    prescriptionDispensing: { findFirst: jest.fn(async () => null) },
    $transaction: jest.fn(async (read: (tx: unknown) => unknown) =>
      read({ prescription: { findFirst: async () => null } }),
    ),
  };
  const redis = {
    isOpen: false,
    isReady: false,
    connect: jest.fn(async () => {
      throw new Error('down');
    }),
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
      .overrideProvider(PHARMACY_REDIS)
      .useValue(redis)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterAll(async () => app?.close());

  const post = async (body: object, role = 'STUDENT', path = PATH) => {
    const response = await fetch(`${url}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        cookie: `__Host-nina-access=t.${role}.x`,
      },
      body: JSON.stringify(body),
    });
    const json = (await response.json()) as { error?: { code: string } };
    return [response.status, json.error?.code];
  };

  const item = (over: object) => ({ ...BODY, items: [{ ...ITEM, ...over }] });
  const lot = (over: object) => item({ lots: [{ ...LOT, ...over }] });
  const recipient = { rut: '11111111-1', name: 'Ana', relationship: 'Madre' };
  const home = { responsible: 'Luis', at: '2026-12-26T10:00:00-03:00' };

  it.each<[string, object]>([
    ['no event id', { ...BODY, eventId: undefined }],
    ['no warehouse', { ...BODY, warehouseId: undefined }],
    ['an event id that is not a UUID', { ...BODY, eventId: 'x' }],
    ['no items', { ...BODY, items: [] }],
    ['items that are not a list', { ...BODY, items: ITEM }],
    ['a list inside the items', { ...BODY, items: [[ITEM]] }],
    ['an item twice', { ...BODY, items: [ITEM, ITEM] }],
    ['nothing delivered at all', item({ lots: [], reason: 'OUT_OF_STOCK' })],
    ['an item without its lots', item({ lots: undefined })],
    ['a lot twice', item({ lots: [LOT, LOT] })],
    ['no units', lot({ quantity: 0 })],
    ['a fraction', lot({ quantity: 1.5 })],
    ['a quantity in text', lot({ quantity: '1' })],
    ['more than the limit', lot({ quantity: 1001 })],
    ['a batch that is not a UUID', lot({ batchId: 'x' })],
    ['a reason that is not one', item({ reason: 'BECAUSE' })],
    ['a null reason', item({ reason: null })],
    ['a null recipient', { ...BODY, recipient: null }],
    ['a null next date', { ...BODY, nextDispatchDate: null }],
    [
      'a next date that is not a day',
      { ...BODY, nextDispatchDate: '2027-02-30' },
    ],
    [
      'a next date with a time',
      { ...BODY, nextDispatchDate: '2027-02-01T00:00:00Z' },
    ],
    [
      'a recipient without a relationship',
      { ...BODY, recipient: { rut: '1-9', name: 'Ana' } },
    ],
    [
      'a blank recipient name',
      { ...BODY, recipient: { ...recipient, name: '  ' } },
    ],
    ['a list of recipients', { ...BODY, recipient: [recipient] }],
    [
      'a home delivery without who takes it',
      { ...BODY, homeDelivery: { at: home.at } },
    ],
    [
      'a home delivery time without offset',
      { ...BODY, homeDelivery: { ...home, at: '2026-12-26T10:00:00' } },
    ],
    [
      'a home delivery on a day that does not exist',
      { ...BODY, homeDelivery: { ...home, at: '2026-02-30T10:00:00-03:00' } },
    ],
    ...[
      '2026-12-26T10:00:00+99:00',
      '2026-12-26T10:00:60Z',
      '0000-01-01T10:00:00Z',
      '9999-12-31T23:00:00-03:00',
    ].map((at): [string, object] => [
      `a home delivery at ${at}`,
      { ...BODY, homeDelivery: { ...home, at } },
    ]),
    ['a patient who did not take it', { ...BODY, pickedUpByPatient: false }],
    ['a null taker', { ...BODY, pickedUpByPatient: null }],
    [
      'the patient and a third party',
      { ...BODY, pickedUpByPatient: true, recipient },
    ],
    [
      'the patient and a home delivery',
      { ...BODY, pickedUpByPatient: true, homeDelivery: home },
    ],
    ['an extra field', { ...BODY, dispensedById: ID }],
    ['an extra field in a lot', lot({ lotNumber: 'L' })],
  ])('answers 400 to %s', async (_label, sent) => {
    expect(await post(sent)).toEqual([400, 'VALIDATION_FAILED']);
    expect(prisma.patient.findUnique).not.toHaveBeenCalled();
  });

  it('has no way to deliver one item on its own', async () => {
    const path = `/patients/${ID}/prescriptions/${ID}/items/${ID}/dispensings`;

    expect(await post({ quantity: 1, eventId: ID }, 'STUDENT', path)).toEqual([
      404,
      'NOT_FOUND',
    ]);
  });

  it('takes an event id in upper case as the same event', () => {
    const eventId = randomUUID();

    expect(
      plainToInstance(DispatchDto, {
        ...BODY,
        eventId: eventId.toUpperCase(),
      }).eventId,
    ).toBe(eventId);
  });

  describe('its reversal', () => {
    const path = `/patients/${ID}/prescriptions/${ID}/dispatches/${ID}/reversal`;

    it.each<[string, object]>([
      ['no reason', {}],
      ['a blank reason', { reason: '  ' }],
      ['a null reason', { reason: null }],
      ['a reason of 501 characters', { reason: 'x'.repeat(501) }],
      ['an extra field', { reason: 'Error', reversedById: ID }],
    ])('answers 400 to %s', async (_label, sent) => {
      expect(await post(sent, 'STUDENT', path)).toEqual([
        400,
        'VALIDATION_FAILED',
      ]);
    });

    it('refuses a role that is not clinical and a prescription of someone else', async () => {
      const body = { reason: 'Error' };
      expect((await post(body, 'OTHER', path))[0]).toBe(403);
      prisma.prescription.count.mockResolvedValueOnce(0);
      expect(await post(body, 'STUDENT', path)).toEqual([
        404,
        'PRESCRIPTION_NOT_FOUND',
      ]);
      // It waits for the same lock as a dispatch, which is down here.
      expect((await post(body, 'STUDENT', path))[0]).toBe(503);
    });
  });

  it('refuses a role that is not clinical', async () => {
    expect((await post(BODY, 'OTHER'))[0]).toBe(403);
  });

  it('answers 404 for a prescription that is not of the patient', async () => {
    prisma.prescription.count.mockResolvedValueOnce(0);

    expect(await post(BODY)).toEqual([404, 'PRESCRIPTION_NOT_FOUND']);
  });

  it('takes a whole body and answers 503 while the lock service is down', async () => {
    expect(
      await post({
        ...BODY,
        items: [
          ITEM,
          { itemId: randomUUID(), lots: [], reason: 'OUT_OF_STOCK' },
        ],
        recipient,
        homeDelivery: home,
      }),
    ).toEqual([503, 'DISPENSING_SERVICE_UNAVAILABLE']);
  });

  it.each<[string, string | null, number, string]>([
    [ID, 'STUDENT', 404, 'PRESCRIPTION_NOT_FOUND'],
    ['nope', 'STUDENT', 400, 'BAD_REQUEST'],
    [ID, 'OTHER', 403, 'FORBIDDEN'],
    [ID, null, 401, 'UNAUTHORIZED'],
  ])('asks what %s can take as %s', async (id, role, status, code) => {
    const response = await fetch(
      `${url}/prescriptions/${id}/dispatch-options`,
      {
        headers: role ? { cookie: `__Host-nina-access=t.${role}.x` } : {},
      },
    );
    const json = (await response.json()) as { error?: { code: string } };

    expect([response.status, json.error?.code]).toEqual([status, code]);
  });
});
