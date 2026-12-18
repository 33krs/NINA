import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService } from './prisma/prisma.service';
import { startLocalApi } from './local-bootstrap';
import { PatientsService } from './patients/patients.service';
import { paginated } from './common/paginated';
import { AccessCredentialService } from './modules/auth/access-credential.service';
import { SessionService } from './modules/auth/session.service';

describe('local HTTPS bootstrap', () => {
  let directory: string;
  let app: NestExpressApplication;
  let port: number;
  let ca: Buffer;
  let signer: { privateKey: KeyObject; publicKey: KeyObject };

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'nina-https-bootstrap-'));
    const key = join(directory, 'tls-key.pem');
    const cert = join(directory, 'tls-cert.pem');
    const signing = join(directory, 'signing-key.pem');
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost',
        '-keyout',
        key,
        '-out',
        cert,
      ],
      { stdio: 'ignore' },
    );
    const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
    signer = pair;
    writeFileSync(
      signing,
      pair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    );
    ca = readFileSync(cert);
    jest
      .spyOn(PrismaService.prototype, 'onModuleInit')
      .mockResolvedValue(undefined);
    jest
      .spyOn(PrismaService.prototype, 'onModuleDestroy')
      .mockResolvedValue(undefined);
    app = await startLocalApi(
      {
        NINA_TLS_CERT_FILE: cert,
        NINA_TLS_KEY_FILE: key,
        NINA_SIGNING_KEY_FILE: signing,
        NINA_AUTH_ISSUER: 'test-issuer',
        NINA_AUTH_AUDIENCE: 'test-audience',
        NINA_AUTH_ACCESS_SECONDS: '60',
        NINA_AUTH_REFRESH_SECONDS: '3600',
        NINA_AUTH_JSON_MAX_BYTES: '1024',
        NINA_AUTH_JSON_TIMEOUT_MS: '1000',
        NINA_AUTH_ATTEMPT_WINDOW_MS: '60000',
        NINA_AUTH_ATTEMPTS_PER_USER: '10',
        NINA_AUTH_ATTEMPTS_GLOBAL: '100',
        NINA_AUTH_TRACKED_USERS: '100',
      },
      0,
    );
    const address = app.getHttpServer().address() as AddressInfo;
    expect(address.address).toBe('127.0.0.1');
    port = address.port;
  });
  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  function send(
    method: string,
    path: string,
    origin = 'https://localhost:3001',
    cookie?: string,
  ) {
    return new Promise<{
      status: number | undefined;
      body: string;
      cookie: unknown;
      cache: unknown;
    }>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          servername: 'localhost',
          port,
          path,
          method,
          ca,
          headers: {
            ...(method === 'POST'
              ? {
                  Origin: origin,
                  'Content-Type': 'application/json',
                  'X-Nina-Csrf-Protection': '1',
                }
              : {}),
            ...(cookie === undefined ? {} : { Cookie: cookie }),
          },
        },
        (res) => {
          let body = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            body += chunk;
          });
          res.on('end', () =>
            resolve({
              status: res.statusCode,
              body,
              cookie: res.headers['set-cookie'],
              cache: res.headers['cache-control'],
            }),
          );
          res.on('error', reject);
        },
      );
      req.on('error', reject);
      req.setTimeout(3000, () => req.destroy(new Error('request timed out')));
      req.end(method === 'POST' ? '{}' : undefined);
    });
  }

  it('mounts auth before default parsing while preserving the clinical guard', async () => {
    expect(await send('GET', '/')).toMatchObject({ status: 200 });
    expect(await send('GET', '/patients')).toMatchObject({ status: 401 });
    for (const path of [
      '/simulation/patients/list',
      '/simulation/patients/classify',
      '/simulation/immunizations/list',
      '/simulation/immunizations/register',
    ]) {
      // Express routes keep their own body format (decision D5): no envelope.
      expect(await send('POST', path)).toMatchObject({
        status: 401,
        body: '{"message":"Request could not be completed"}',
        cache: 'no-store',
      });
    }
    expect(await send('GET', '/simulation/patients/list')).toMatchObject({
      status: 404,
    });
    for (const [path, status] of [
      ['/auth/login', 400],
      ['/auth/refresh', 401],
      ['/auth/logout', 401],
    ] as const) {
      const result = await send('POST', path);
      expect(result).toMatchObject({
        status,
        body: '{"message":"Authentication failed"}',
        cookie: undefined,
        cache: 'no-store',
      });
    }
    expect(
      await send('POST', '/auth/login', 'https://untrusted.invalid'),
    ).toMatchObject({ status: 403, cookie: undefined });
  });

  it('admits a real signed access session to clinical routes and rechecks it online', async () => {
    const sessionId = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const ownerId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    const account = {
      id: ownerId,
      username: 'practice-student',
      role: 'STUDENT' as const,
      authVersion: 0,
    };
    const validate = jest
      .spyOn(SessionService.prototype, 'validate')
      .mockResolvedValue(account);
    const findAll = jest
      .spyOn(PatientsService.prototype, 'findAll')
      .mockResolvedValue(paginated([], { total: 0, page: 1, pageSize: 20 }));
    const credentials = (keys: {
      privateKey: KeyObject;
      publicKey: KeyObject;
    }) =>
      new AccessCredentialService(new SessionService({} as never), {
        ...keys,
        issuer: 'test-issuer',
        audience: 'test-audience',
        lifetimeSeconds: 60,
      });
    try {
      const token = await credentials(signer).issue(sessionId, ownerId, 0);
      expect(typeof token).toBe('string');
      const cookie = `__Host-nina-access=${token}`;

      expect(await send('GET', '/patients', undefined, cookie)).toMatchObject({
        status: 200,
        body: '{"data":[],"meta":{"total":0,"page":1,"pageSize":20}}',
      });
      expect(findAll).toHaveBeenCalledTimes(1);
      expect(
        await send('DELETE', `/patients/${ownerId}`, undefined, cookie),
      ).toMatchObject({ status: 403 });

      const foreign = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const forged = await credentials(foreign).issue(sessionId, ownerId, 0);
      expect(
        await send(
          'GET',
          '/patients',
          undefined,
          `__Host-nina-access=${forged}`,
        ),
      ).toMatchObject({ status: 401 });

      // Revocation is observed on the next request, not cached in the token.
      validate.mockResolvedValue(null);
      expect(await send('GET', '/patients', undefined, cookie)).toMatchObject({
        status: 401,
      });
      expect(findAll).toHaveBeenCalledTimes(1);
    } finally {
      validate.mockRestore();
      findAll.mockRestore();
    }
  });

  it('answers every Nest error with the envelope on the real startup, and keeps Express bodies', async () => {
    const sessionId = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const ownerId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    const validate = jest
      .spyOn(SessionService.prototype, 'validate')
      .mockResolvedValue({
        id: ownerId,
        username: 'practice-admin',
        role: 'ADMIN' as const,
        authVersion: 0,
      });
    const create = jest
      .spyOn(PatientsService.prototype, 'create')
      .mockResolvedValue({ id: 'x' } as never);
    const findAll = jest
      .spyOn(PatientsService.prototype, 'findAll')
      .mockRejectedValue(new Error('secret SELECT detail'));
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const call = (
      method: string,
      path: string,
      headers: Record<string, string>,
      body?: string,
    ) =>
      new Promise<{ status: number | undefined; body: string }>(
        (resolveCall, rejectCall) => {
          const req = request(
            {
              host: '127.0.0.1',
              port,
              servername: 'localhost',
              path,
              method,
              ca,
              headers,
            },
            (res) => {
              let text = '';
              res.setEncoding('utf8');
              res.on('data', (chunk: string) => (text += chunk));
              res.on('end', () =>
                resolveCall({ status: res.statusCode, body: text }),
              );
            },
          );
          req.on('error', rejectCall);
          req.end(body);
        },
      );
    const error = (statusCode: number, code: string, message: string) =>
      JSON.stringify({ error: { statusCode, code, message } });
    try {
      const token = await new AccessCredentialService(
        new SessionService({} as never),
        {
          ...signer,
          issuer: 'test-issuer',
          audience: 'test-audience',
          lifetimeSeconds: 60,
        },
      ).issue(sessionId, ownerId, 0);
      const adm = {
        Cookie: `__Host-nina-access=${token}`,
        Origin: 'https://localhost:3001',
        'X-NINA-CSRF-Protection': '1',
        'Content-Type': 'application/json',
      };
      const patient = {
        rut: '1-9',
        firstName: 'A',
        lastName: 'B',
        dateOfBirth: '1990-01-01',
        sex: 'FEMALE' as const,
        healthInsurance: 'NONE' as const,
      };

      expect(await call('GET', '/patients', {})).toEqual({
        status: 401,
        body: error(401, 'UNAUTHORIZED', 'Unauthorized'),
      });
      expect(await call('GET', '/no-such-route', {})).toEqual({
        status: 404,
        body: error(404, 'NOT_FOUND', 'Cannot GET /no-such-route'),
      });
      expect(
        await call(
          'POST',
          '/patients',
          adm,
          JSON.stringify({ ...patient, isSimulated: false }),
        ),
      ).toEqual({
        status: 400,
        body: JSON.stringify({
          error: {
            statusCode: 400,
            code: 'VALIDATION_FAILED',
            message: 'property isSimulated should not exist',
            details: [
              {
                field: 'isSimulated',
                message: 'property isSimulated should not exist',
              },
            ],
          },
        }),
      });
      expect(await call('POST', '/patients', adm, '{"rut":')).toMatchObject({
        status: 400,
        body: expect.stringMatching(
          /^\{"error":\{"statusCode":400,"code":"BAD_REQUEST","message":".*JSON.*"\}\}$/,
        ),
      });
      expect(
        await call(
          'POST',
          '/patients',
          adm,
          JSON.stringify({ ...patient, firstName: 'x'.repeat(300_000) }),
        ),
      ).toEqual({
        status: 413,
        body: error(413, 'PAYLOAD_TOO_LARGE', 'Payload Too Large'),
      });
      expect(await call('GET', '/patients', { Cookie: adm.Cookie })).toEqual({
        status: 500,
        body: error(500, 'INTERNAL_SERVER_ERROR', 'Internal server error'),
      });
      expect(
        await call('POST', '/patients', adm, JSON.stringify(patient)),
      ).toEqual({
        status: 201,
        body: '{"data":{"id":"x"}}',
      });
      // Express routes keep their own bodies on the same listener.
      expect(
        await call('POST', '/simulation/patients/list', adm, '{"a":'),
      ).toMatchObject({
        status: expect.any(Number),
        body: expect.not.stringContaining('"error"'),
      });
      expect(findAll).toHaveBeenCalledTimes(1);
      expect(create).toHaveBeenCalledTimes(1);
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      validate.mockRestore();
      create.mockRestore();
      findAll.mockRestore();
      log.mockRestore();
    }
  });

  it('applies parsers, admission, isSimulated rejection, HEAD and expiry on the real startup', async () => {
    const https = await import('node:https');
    const jwtLib = await import('jsonwebtoken');
    const sessionId = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const ownerId = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
    const validate = jest
      .spyOn(SessionService.prototype, 'validate')
      .mockResolvedValue({
        id: ownerId,
        username: 'practice-admin',
        role: 'ADMIN' as const,
        authVersion: 0,
      });
    const create = jest
      .spyOn(PatientsService.prototype, 'create')
      .mockResolvedValue({ id: 'x' } as never);
    const findOne = jest
      .spyOn(PatientsService.prototype, 'findOne')
      .mockResolvedValue({ id: 'x' } as never);
    const remove = jest
      .spyOn(PatientsService.prototype, 'remove')
      .mockResolvedValue({ id: 'x' } as never);
    const go = (
      method: string,
      path: string,
      headers: Record<string, string>,
      body?: string,
    ) =>
      new Promise<number>((resolveGo, rejectGo) => {
        const req = https.request(
          {
            host: '127.0.0.1',
            port,
            servername: 'localhost',
            path,
            method,
            ca,
            headers,
          },
          (res) => {
            res.resume();
            res.on('end', () => resolveGo(res.statusCode ?? 0));
          },
        );
        req.on('error', rejectGo);
        req.end(body);
      });
    try {
      const token = await new AccessCredentialService(
        new SessionService({} as never),
        {
          ...signer,
          issuer: 'test-issuer',
          audience: 'test-audience',
          lifetimeSeconds: 60,
        },
      ).issue(sessionId, ownerId, 0);
      const now = Math.floor(Date.now() / 1000);
      const expired = jwtLib.sign(
        {
          sub: ownerId,
          sid: sessionId,
          authVersion: 0,
          iat: now - 120,
          exp: now - 60,
        },
        signer.privateKey,
        {
          algorithm: 'RS256',
          issuer: 'test-issuer',
          audience: 'test-audience',
          header: { alg: 'RS256', typ: 'nina-access+jwt' },
        },
      );
      const c = { Cookie: `__Host-nina-access=${token}` };
      const adm = {
        ...c,
        Origin: 'https://localhost:3001',
        'X-NINA-CSRF-Protection': '1',
        'Content-Type': 'application/json',
      };
      const body = JSON.stringify({
        rut: '1-9',
        firstName: 'A',
        lastName: 'B',
        dateOfBirth: '1990-01-01',
        sex: 'FEMALE' as const,
        healthInsurance: 'NONE' as const,
      });
      const id = '3dfc6dbf-c6f9-478b-b7dc-ff6d9a622137';
      const observed = {
        expired: await go('GET', '/patients', {
          Cookie: `__Host-nina-access=${expired}`,
        }),
        headReal: await go('HEAD', `/patients/${id}`, c),
        headRoot: await go('HEAD', '/', {}),
        urlencoded: await go(
          'POST',
          '/patients',
          { ...adm, 'Content-Type': 'application/x-www-form-urlencoded' },
          'rut=1-9&firstName=A&lastName=B&dateOfBirth=1990-01-01',
        ),
        noCsrf: await go(
          'POST',
          '/patients',
          {
            ...c,
            Origin: 'https://localhost:3001',
            'Content-Type': 'application/json',
          },
          body,
        ),
        crossSite: await go(
          'POST',
          '/patients',
          { ...adm, 'Sec-Fetch-Site': 'cross-site' },
          body,
        ),
        withFlag: await go(
          'POST',
          '/patients',
          adm,
          JSON.stringify({ ...JSON.parse(body), isSimulated: false }),
        ),
        ok: await go('POST', '/patients', adm, body),
        deleteAdmitted: await go('DELETE', `/patients/${id}`, {
          ...adm,
          'Content-Type': 'application/json',
        }),
        families: await go('GET', '/families', c),
      };
      expect(observed).toEqual({
        expired: 401,
        headReal: 200,
        headRoot: 401,
        urlencoded: 403,
        noCsrf: 403,
        crossSite: 403,
        withFlag: 400,
        ok: 201,
        deleteAdmitted: 403,
        families: 403,
      });
      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0][0]).not.toHaveProperty('isSimulated');
      expect(findOne).toHaveBeenCalledTimes(1);
      expect(remove).not.toHaveBeenCalled();
    } finally {
      validate.mockRestore();
      create.mockRestore();
      findOne.mockRestore();
      remove.mockRestore();
    }
  });
});
