import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { PHARMACY_REDIS } from '../pharmacy/pharmacy-lock.service';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '00000000-0000-4000-8000-000000000001';
const PATH = `/patients/${ID}/prescriptions/${ID}/items/${ID}/dispensings`;

describe('POST a dispensing over HTTP (dependency doubles)', () => {
  const prisma = {
    patient: { findUnique: jest.fn(async () => ({ id: ID })) },
    prescription: { count: jest.fn(async () => 1) },
    prescriptionDispensing: { findFirst: jest.fn(async () => null) },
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

  const post = async (body: object, role = 'STUDENT') => {
    const response = await fetch(`${url}${PATH}`, {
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

  it.each([
    ['no quantity', { eventId: ID }],
    ['zero', { quantity: 0, eventId: ID }],
    ['a fraction', { quantity: 1.5, eventId: ID }],
    ['text', { quantity: '2', eventId: ID }],
    ['more than the limit', { quantity: 1001, eventId: ID }],
    ['no event id', { quantity: 1 }],
    ['an event id that is not a UUID', { quantity: 1, eventId: 'x' }],
    ['an extra field', { quantity: 1, eventId: ID, dispensedById: ID }],
  ])('answers 400 to %s', async (_label, body) => {
    expect(await post(body)).toEqual([400, 'VALIDATION_FAILED']);
    expect(prisma.patient.findUnique).not.toHaveBeenCalled();
  });

  it('refuses a role that is not clinical', async () => {
    expect((await post({ quantity: 1, eventId: ID }, 'OTHER'))[0]).toBe(403);
  });

  it('answers 503 while the lock service is down', async () => {
    expect(await post({ quantity: 1, eventId: ID })).toEqual([
      503,
      'DISPENSING_SERVICE_UNAVAILABLE',
    ]);
  });
});
