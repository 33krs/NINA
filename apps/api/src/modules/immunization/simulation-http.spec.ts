import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SimulationAccessPolicy } from './simulation-access-policy';
import { SimulationOperations } from './simulation-operations';
import { createSimulationHttpHandlers } from './simulation-http';

const { fetch } = globalThis;
const origin = 'https://localhost:3001';
const token = `${randomUUID()}.${randomUUID()}.${randomUUID()}`;
const patientId = randomUUID();
const actorId = randomUUID();
let role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN' = 'STUDENT';
const verifySession = jest.fn(async (value: unknown) =>
  value === token
    ? {
        sessionId: randomUUID(),
        account: { id: actorId, username: 'practice', role, authVersion: 0 },
      }
    : null,
);
const create = jest.fn(async () => undefined);
const classify = jest.fn(async () => true);
const listSimulated = jest.fn(async (status: unknown) => {
  void status;
  return [];
});
const operations = new SimulationOperations(
  new SimulationAccessPolicy({ verifySession }),
  { listSimulated, isSimulated: async () => true },
  { findByPatient: async () => [], create },
  { markPatientSimulated: classify },
);
let server: Server;
let base: string;

async function post(
  path: string,
  body: string,
  cookie = true,
  requestOrigin = origin,
  idempotencyKey?: string,
) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      origin: requestOrigin,
      'content-type': 'application/json',
      'x-nina-csrf-protection': '1',
      ...(idempotencyKey ? { 'x-nina-idempotency-key': idempotencyKey } : {}),
      ...(cookie ? { cookie: `__Host-nina-access=${token}` } : {}),
    },
    body,
  });
}

beforeAll(async () => {
  const app = express();
  const handlers = createSimulationHttpHandlers(operations, {
    canonicalOrigin: origin,
    jsonLimits: { maxBytes: 2048, readTimeoutMs: 1000 },
  });
  app.post('/patients', handlers.listPatients);
  app.post('/classify', handlers.classify);
  app.post('/records', handlers.listImmunizations);
  app.post('/register', handlers.register);
  server = await new Promise<Server>((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
});

describe('simulation HTTP admission', () => {
  it('denies missing access cookies and cross-origin requests', async () => {
    expect((await post('/patients', '{}', false)).status).toBe(401);
    expect(
      (await post('/patients', '{}', true, 'https://untrusted.test')).status,
    ).toBe(403);
  });
  it('labels reads as simulations and denies student classification', async () => {
    role = 'STUDENT';
    const response = await post('/patients', '{}');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ kind: 'simulation', patients: [] });
    expect(
      (await post('/classify', JSON.stringify({ patientId }))).status,
    ).toBe(401);
    expect(classify).not.toHaveBeenCalled();
  });
  it('lists the active patients by default, and the passive or all of them when asked', async () => {
    role = 'STUDENT';
    listSimulated.mockClear();
    for (const body of [
      {},
      { status: 'ACTIVE' },
      { status: 'PASSIVE' },
      { status: 'ALL' },
    ])
      expect((await post('/patients', JSON.stringify(body))).status).toBe(200);
    expect(listSimulated.mock.calls.map((call) => call[0])).toEqual([
      'ACTIVE',
      'ACTIVE',
      'PASSIVE',
      'ALL',
    ]);
    for (const body of [
      { status: 'active' },
      { status: null },
      { status: 'ALL', page: 1 },
      { other: 'ALL' },
    ])
      expect((await post('/patients', JSON.stringify(body))).status).toBe(400);
    for (const body of [
      '[]',
      '"ALL"',
      'null',
      '1',
      '{"status":["ALL"]}',
      '{"status":" ALL"}',
    ])
      expect((await post('/patients', body)).status).toBe(400);
    expect(listSimulated).toHaveBeenCalledTimes(4);
  });
  it('uses the verified actor, never a request body actor', async () => {
    role = 'STUDENT';
    const body = {
      patientId,
      vaccineCode: 'practice',
      dateAdministered: '2026-01-01',
    };
    expect(
      (
        await post(
          '/register',
          JSON.stringify({ ...body, actorId: randomUUID() }),
        )
      ).status,
    ).toBe(400);
    expect((await post('/register', JSON.stringify(body))).status).toBe(204);
    expect(create).toHaveBeenCalledWith(body, actorId);
  });
  it('passes a valid request key alongside the verified actor', async () => {
    role = 'STUDENT';
    const key = randomUUID();
    const body = {
      patientId,
      vaccineCode: 'practice',
      dateAdministered: '2026-01-01',
    };
    expect(
      (await post('/register', JSON.stringify(body), true, origin, key)).status,
    ).toBe(204);
    expect(create).toHaveBeenLastCalledWith(body, actorId, key);
    expect(
      (await post('/register', JSON.stringify(body), true, origin, 'invalid'))
        .status,
    ).toBe(400);
  });
  it('rejects instructor classification', async () => {
    classify.mockClear();
    role = 'INSTRUCTOR';
    expect(
      (await post('/classify', JSON.stringify({ patientId }))).status,
    ).toBe(401);
    expect(classify).not.toHaveBeenCalled();
  });
  it('answers a classification blocked by a family link with the generic 409', async () => {
    role = 'ADMIN';
    classify.mockClear();
    classify.mockRejectedValueOnce(new ConflictException());
    const response = await post('/classify', JSON.stringify({ patientId }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      message: 'Request could not be completed',
    });
    expect(classify).toHaveBeenCalledWith(patientId, actorId);
  });
  it('allows administrator classification and rejects invalid dates and duplicate keys', async () => {
    role = 'ADMIN';
    expect(
      (await post('/classify', JSON.stringify({ patientId }))).status,
    ).toBe(204);
    expect(classify).toHaveBeenCalledWith(patientId, actorId);
    expect(
      (await post('/classify', JSON.stringify({ patientId: patientId + '\n' })))
        .status,
    ).toBe(400);
    expect(
      (
        await post(
          '/register',
          JSON.stringify({
            patientId,
            vaccineCode: 'practice',
            dateAdministered: '2026-02-30',
          }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await post(
          '/classify',
          `{"patientId":"${patientId}","patientId":"${patientId}"}`,
        )
      ).status,
    ).toBe(400);
  });
});
