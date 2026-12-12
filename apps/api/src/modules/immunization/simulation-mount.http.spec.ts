import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import express from 'express';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import * as jwt from 'jsonwebtoken';
import type { PrismaService } from '../../prisma/prisma.service';
import { mountSimulationRoutes } from './simulation-mount';

const { fetch } = globalThis;
const origin = 'https://localhost:3001';
const owner = randomUUID();
const sessionId = randomUUID();
const patientId = randomUUID();
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
let role: 'STUDENT' | 'INSTRUCTOR' | 'ADMIN' = 'STUDENT';
let revoked = false;
const findUnique = jest.fn(async () => ({
  userId: owner,
  authVersion: 0,
  createdAt: new Date(Date.now() - 1000),
  expiresAt: null,
  revokedAt: revoked ? new Date() : null,
  user: {
    id: owner,
    username: 'practice',
    role,
    isActive: true,
    authVersion: 0,
  },
}));
const prisma = {
  $transaction: async (work: (tx: unknown) => Promise<unknown>) =>
    work({ authSession: { findUnique } }),
  $queryRaw: async () => [
    { id: patientId, firstName: 'Synthetic', lastName: 'Practice' },
  ],
} as unknown as PrismaService;
const markPatientSimulated = jest.fn(async () => true);
const create = jest.fn(async () => undefined);
const repository = { markPatientSimulated };
const records = { create, findByPatient: async () => [] };
let server: Server;
let base: string;
function issue(): string {
  return jwt.sign({ sub: owner, sid: sessionId, authVersion: 0 }, privateKey, {
    algorithm: 'RS256',
    issuer: 'nina-test',
    audience: 'nina-browser-test',
    expiresIn: 60,
    header: { alg: 'RS256', typ: 'nina-access+jwt' },
  });
}
async function post(path: string, token: string, body: unknown) {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      'x-nina-csrf-protection': '1',
      cookie: `__Host-nina-access=${token}`,
    },
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  const app = express();
  mountSimulationRoutes(
    app,
    prisma,
    {
      canonicalOrigin: origin,
      jsonLimits: { maxBytes: 2048, readTimeoutMs: 1000 },
      accessCredentialConfig: {
        privateKey,
        publicKey,
        issuer: 'nina-test',
        audience: 'nina-browser-test',
        lifetimeSeconds: 60,
      },
    },
    repository,
    records,
  );
  app.use((_req, res) => res.status(401).end());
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

describe('mounted simulation routes', () => {
  it('checks the real signed session and current role on every request', async () => {
    const token = issue();
    role = 'STUDENT';
    revoked = false;
    expect((await post('/simulation/patients/list', token, {})).status).toBe(
      200,
    );
    expect(
      (await post('/simulation/patients/classify', token, { patientId }))
        .status,
    ).toBe(401);
    expect(markPatientSimulated).not.toHaveBeenCalled();
    role = 'INSTRUCTOR';
    expect(
      (await post('/simulation/patients/classify', token, { patientId }))
        .status,
    ).toBe(401);
    expect(markPatientSimulated).not.toHaveBeenCalled();
    role = 'ADMIN';
    expect(
      (await post('/simulation/patients/classify', token, { patientId }))
        .status,
    ).toBe(204);
    expect(markPatientSimulated).toHaveBeenCalledWith(patientId, owner);
    revoked = true;
    expect((await post('/simulation/patients/list', token, {})).status).toBe(
      401,
    );
    expect(findUnique).toHaveBeenCalledTimes(5);
  });
  it('allows a student to register and list only through the verified session', async () => {
    role = 'STUDENT';
    revoked = false;
    const token = issue();
    const input = {
      patientId,
      vaccineCode: 'practice',
      dateAdministered: '2026-01-01',
    };
    expect(
      (await post('/simulation/immunizations/register', token, input)).status,
    ).toBe(204);
    expect(create).toHaveBeenCalledWith(input, owner);
    const response = await post('/simulation/immunizations/list', token, {
      patientId,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      kind: 'simulation',
      immunizations: [],
    });
  });
  it('does not open general clinical routes or accept forged access tokens', async () => {
    revoked = false;
    const fake = `${randomUUID()}.${randomUUID()}.${randomUUID()}`;
    expect((await post('/simulation/patients/list', fake, {})).status).toBe(
      401,
    );
    expect((await post('/patients', issue(), {})).status).toBe(401);
  });
});
