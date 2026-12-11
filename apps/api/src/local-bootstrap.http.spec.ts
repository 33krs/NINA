import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaService } from './prisma/prisma.service';
import { startLocalApi } from './local-bootstrap';
import { PatientsService } from './patients/patients.service';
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
      expect(await send('POST', path)).toMatchObject({
        status: 401,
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
      .mockResolvedValue([]);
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
        body: '[]',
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
});
