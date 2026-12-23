import { Controller, Get, Post, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import type { NextFunction, Request, Response } from 'express';
import { Buffer } from 'node:buffer';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import * as jwt from 'jsonwebtoken';
import { AppModule } from '../../app.module';
import { FamiliesService } from '../../families/families.service';
import { PatientsService } from '../../patients/patients.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentsService } from '../appointments/appointments.service';
import { EncountersService } from '../encounters/encounters.service';
import { OdontogramService } from '../odontogram/odontogram.service';
import {
  AccessCredentialService,
  type VerifiedAccessSession,
} from './access-credential.service';
import type { SessionService } from './session.service';
import {
  CLINICAL_ROLES,
  CurrentAccount,
  Public,
  Roles,
  verifiedSessionOf,
} from './access-boundary';
import { BrowserRequestPolicy } from './browser-request-policy';

const ORIGIN = 'https://localhost:3001';
const ISSUER = 'verify-issuer';
const AUDIENCE = 'verify-audience';
const PID = '3dfc6dbf-c6f9-478b-b7dc-ff6d9a622137';
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const foreignKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });

type Role = 'ADMIN' | 'INSTRUCTOR' | 'STUDENT';
const accounts = new Map<string, VerifiedAccessSession['account'] | 'throw'>();

const sessions = {
  validate: jest.fn(async (sid: unknown) => {
    const found = accounts.get(sid as string);
    if (found === 'throw') throw new Error('db down');
    return found ?? null;
  }),
};
const config = {
  privateKey: keys.privateKey,
  publicKey: keys.publicKey,
  issuer: ISSUER,
  audience: AUDIENCE,
  lifetimeSeconds: 300,
};
const verifier = new AccessCredentialService(
  sessions as unknown as SessionService,
  config,
);

async function tokenFor(role: Role): Promise<string> {
  const sid = randomUUID();
  const uid = randomUUID();
  accounts.set(sid, {
    id: uid,
    username: `${role.toLowerCase()}-x`,
    role,
    authVersion: 0,
  });
  const token = await verifier.issue(sid, uid, 0);
  if (!token) throw new Error('issue failed');
  return token;
}

@Controller('verified-token-probe')
class VerifiedTokenProbeController {
  @Get('public-account')
  @Public()
  publicAccount(@CurrentAccount() current: VerifiedAccessSession) {
    return current;
  }

  @Get('account')
  @Roles(...CLINICAL_ROLES)
  account(@CurrentAccount() current: VerifiedAccessSession) {
    return current;
  }

  @Post('admin-only')
  @Roles('ADMIN')
  adminOnly() {
    return { reached: true };
  }

  @Post('undecorated')
  undecorated() {
    return { reached: true };
  }
}

function mocks<K extends string>(names: readonly K[]): Record<K, jest.Mock> {
  return Object.fromEntries(
    names.map((n) => [n, jest.fn(async () => ({ id: PID }))]),
  ) as Record<K, jest.Mock>;
}
const patients = mocks([
  'create',
  'findAll',
  'findOne',
  'update',
  'remove',
] as const);
const families = mocks([
  'create',
  'findAll',
  'findOne',
  'update',
  'remove',
] as const);
const appointments = mocks(['reserve'] as const);
const encounters = mocks(['create'] as const);
const odontogram = mocks([
  'getCurrent',
  'replaceCurrent',
  'getVersions',
] as const);
const allMocks = [patients, families, appointments, encounters, odontogram];
const calls = () =>
  allMocks.reduce(
    (sum, m) =>
      sum +
      Object.values(m).reduce(
        (s, f) => s + (f as jest.Mock).mock.calls.length,
        0,
      ),
    0,
  );

async function build(
  bound: boolean,
): Promise<{ app: INestApplication; port: number }> {
  const builder = Test.createTestingModule({
    imports: [
      bound
        ? AppModule.withAccessBoundary(() => ({
            verifier,
            admission: new BrowserRequestPolicy(ORIGIN),
          }))
        : AppModule,
    ],
    controllers: [VerifiedTokenProbeController],
  })
    .overrideProvider(PrismaService)
    .useValue({})
    .overrideProvider('APPOINTMENT_REDIS')
    .useValue({ isOpen: false });
  for (const [service, value] of [
    [PatientsService, patients],
    [FamiliesService, families],
    [AppointmentsService, appointments],
    [EncountersService, encounters],
    [OdontogramService, odontogram],
  ] as const) {
    builder.overrideProvider(service).useValue(value);
  }
  const module = await builder.compile();
  const app = module.createNestApplication({ logger: false });
  app.use((req: Request, _res: Response, next: NextFunction) => {
    // Untrusted earlier middleware tries to forge identity in several ways.
    const r = req as unknown as Record<string | symbol, unknown>;
    r.user = { role: 'ADMIN' };
    r.session = { role: 'ADMIN' };
    r[Symbol('nina.verifiedAccessSession')] = { forged: true };
    r[Symbol.for('nina.verifiedAccessSession')] = { forged: true };
    next();
  });
  await app.listen(0, '127.0.0.1');
  return { app, port: (app.getHttpServer().address() as AddressInfo).port };
}

interface Reply {
  status: number;
  body: string;
}
function send(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, method, path, headers },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (data += c));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: data }),
        );
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}
function raw(port: number, text: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1');
    let data = '';
    socket.setEncoding('utf8');
    socket.on('data', (c: string) => (data += c));
    socket.on('close', () =>
      resolve(Number(/^HTTP\/1\.1 (\d{3})/.exec(data)?.[1] ?? 0)),
    );
    socket.on('error', reject);
    socket.write(text);
  });
}

const admission = {
  Origin: ORIGIN,
  'X-NINA-CSRF-Protection': '1',
  'Content-Type': 'application/json',
};
const patientBody = JSON.stringify({
  rut: '1-9',
  firstName: 'Sim',
  lastName: 'Patient',
  dateOfBirth: '1990-01-01',
  sex: 'FEMALE' as const,
  healthInsurance: 'NONE' as const,
});

describe('access boundary with real RS256 access tokens (service doubles)', () => {
  let app: INestApplication;
  let port: number;
  const tokens = {} as Record<Role, string>;
  beforeAll(async () => {
    ({ app, port } = await build(true));
    for (const role of ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const)
      tokens[role] = await tokenFor(role);
  });
  afterAll(async () => app?.close());
  beforeEach(() => {
    for (const m of allMocks)
      for (const f of Object.values(m)) (f as jest.Mock).mockClear();
  });
  const cookie = (t: string) => ({ Cookie: `__Host-nina-access=${t}` });

  it('S1: anonymous, bearer, wrong cookie name, forged, expired, alg-none, revoked, throwing, duplicated cookies -> 401', async () => {
    const valid = tokens.STUDENT;
    const sid = randomUUID();
    const uid = randomUUID();
    accounts.set(sid, {
      id: uid,
      username: 'exp',
      role: 'ADMIN',
      authVersion: 0,
    });
    const now = Math.floor(Date.now() / 1000);
    const expired = jwt.sign(
      { sub: uid, sid, authVersion: 0, iat: now - 400, exp: now - 100 },
      keys.privateKey,
      {
        algorithm: 'RS256',
        issuer: ISSUER,
        audience: AUDIENCE,
        header: { alg: 'RS256', typ: 'nina-access+jwt' },
      },
    );
    const forged = jwt.sign(
      { sub: uid, sid, authVersion: 0, iat: now, exp: now + 60 },
      foreignKeys.privateKey,
      {
        algorithm: 'RS256',
        issuer: ISSUER,
        audience: AUDIENCE,
        header: { alg: 'RS256', typ: 'nina-access+jwt' },
      },
    );
    const b64 = (o: object) =>
      Buffer.from(JSON.stringify(o)).toString('base64url');
    const algNone = `${b64({ alg: 'none', typ: 'nina-access+jwt' })}.${b64({ sub: uid, sid, authVersion: 0, iat: now, exp: now + 60, iss: ISSUER, aud: AUDIENCE })}.sig`;
    const revokedSid = randomUUID();
    accounts.set(revokedSid, {
      id: uid,
      username: 'rev',
      role: 'ADMIN',
      authVersion: 0,
    });
    const revoked = (await verifier.issue(revokedSid, uid, 0))!;
    accounts.delete(revokedSid);
    const throwingSid = randomUUID();
    accounts.set(throwingSid, {
      id: uid,
      username: 'thr',
      role: 'ADMIN',
      authVersion: 0,
    });
    const throwing = (await verifier.issue(throwingSid, uid, 0))!;
    accounts.set(throwingSid, 'throw');

    const cases: Array<[string, Record<string, string>]> = [
      ['anonymous', {}],
      ['bearer', { Authorization: `Bearer ${valid}` }],
      ['wrong cookie name', { Cookie: `nina-access=${valid}` }],
      ['token in refresh cookie', { Cookie: `__Host-nina-refresh=${valid}` }],
      [
        'duplicate in one header',
        { Cookie: `__Host-nina-access=${valid}; __Host-nina-access=${valid}` },
      ],
      ['forged', cookie(forged)],
      ['expired', cookie(expired)],
      ['alg none', cookie(algNone)],
      ['revoked', cookie(revoked)],
      ['verifier throws', cookie(throwing)],
      ['x-user header', { 'X-User': 'ADMIN', 'X-Role': 'ADMIN' }],
    ];
    const observed: Record<string, number> = {};
    for (const [name, headers] of cases)
      observed[name] = (await send(port, 'GET', '/patients', headers)).status;
    expect(observed).toEqual(Object.fromEntries(cases.map(([n]) => [n, 401])));
    // Two Cookie header lines, each valid on its own.
    expect(
      await raw(
        port,
        `GET /patients HTTP/1.1\r\nHost: x\r\nCookie: __Host-nina-access=${valid}\r\nCookie: __Host-nina-access=${valid}\r\nConnection: close\r\n\r\n`,
      ),
    ).toBe(401);
    expect(calls()).toBe(0);
    expect((await send(port, 'GET', '/patients', cookie(valid))).status).toBe(
      200,
    );
  });

  it('S1/S4: role changes are read online; a role absent from @Roles gets 403', async () => {
    const sid = randomUUID();
    const uid = randomUUID();
    accounts.set(sid, {
      id: uid,
      username: 'chg',
      role: 'STUDENT',
      authVersion: 0,
    });
    const token = (await verifier.issue(sid, uid, 0))!;
    const post = () =>
      send(
        port,
        'POST',
        '/verified-token-probe/admin-only',
        { ...cookie(token), ...admission },
        '{}',
      );
    expect((await post()).status).toBe(403);
    accounts.set(sid, {
      id: uid,
      username: 'chg',
      role: 'ADMIN',
      authVersion: 0,
    });
    expect((await post()).status).toBe(201);
  });

  it('S2: undecorated route -> 401 without session, 403 with any role (all methods)', async () => {
    expect(
      (
        await send(
          port,
          'POST',
          '/verified-token-probe/undecorated',
          admission,
          '{}',
        )
      ).status,
    ).toBe(401);
    for (const role of ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const)
      expect(
        (
          await send(
            port,
            'POST',
            '/verified-token-probe/undecorated',
            { ...cookie(tokens[role]), ...admission },
            '{}',
          )
        ).status,
      ).toBe(403);
  });

  it('S3: GET / public; HEAD / 401 anonymous and 403 with session; POST / 404', async () => {
    expect(await send(port, 'GET', '/')).toMatchObject({ status: 200 });
    expect((await send(port, 'HEAD', '/')).status).toBe(401);
    expect((await send(port, 'HEAD', '/', cookie(tokens.ADMIN))).status).toBe(
      403,
    );
    expect((await send(port, 'POST', '/', admission, '{}')).status).toBe(404);
    // @Public does not bypass @CurrentAccount: still no session -> 401.
    expect(
      (
        await send(
          port,
          'GET',
          '/verified-token-probe/public-account',
          cookie(tokens.ADMIN),
        )
      ).status,
    ).toBe(401);
  });

  it('S4: every clinical route admits every role; DELETE /patients/:id and /families stay 403', async () => {
    const routes: Array<[string, string, string | undefined, number]> = [
      ['GET', '/patients', undefined, 200],
      ['GET', `/patients/${PID}`, undefined, 200],
      ['HEAD', `/patients/${PID}`, undefined, 200],
      ['POST', '/patients', patientBody, 201],
      ['PATCH', `/patients/${PID}`, JSON.stringify({ firstName: 'X' }), 200],
      [
        'POST',
        '/appointments',
        JSON.stringify({
          patientId: PID,
          professionalId: '00000000-0000-4000-8000-000000000001',
          startTime: '2026-01-01T10:00:00Z',
          endTime: '2026-01-01T10:30:00Z',
          status: 'PENDING',
        }),
        201,
      ],
      [
        'POST',
        '/encounters',
        JSON.stringify({ appointmentId: PID, status: 'IN_PROGRESS' }),
        201,
      ],
      ['GET', `/patients/${PID}/odontogram`, undefined, 200],
      [
        'PUT',
        `/patients/${PID}/odontogram`,
        JSON.stringify({ teethStates: { a: 1 } }),
        200,
      ],
      ['GET', `/patients/${PID}/odontogram/history`, undefined, 200],
    ];
    const observed: string[] = [];
    for (const role of ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const)
      for (const [method, path, body, expected] of routes) {
        const headers = { ...cookie(tokens[role]), ...(body ? admission : {}) };
        const r = await send(port, method, path, headers, body);
        if (
          r.status !== expected &&
          !(r.status === 400 && path === '/encounters')
        )
          observed.push(`${role} ${method} ${path} -> ${r.status} ${r.body}`);
      }
    expect(observed).toEqual([]);
    patients.remove.mockClear();
    const denied: Array<[string, string, string | undefined]> = [
      ['DELETE', `/patients/${PID}`, undefined],
      ['GET', '/families', undefined],
      ['GET', `/families/${PID}`, undefined],
      ['POST', '/families', JSON.stringify({ name: 'F' })],
      ['PATCH', `/families/${PID}`, JSON.stringify({ name: 'F' })],
      ['DELETE', `/families/${PID}`, undefined],
    ];
    for (const role of ['ADMIN', 'INSTRUCTOR', 'STUDENT'] as const)
      for (const [method, path, body] of denied) {
        const headers = {
          ...cookie(tokens[role]),
          Origin: ORIGIN,
          'X-NINA-CSRF-Protection': '1',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        };
        expect(
          `${role} ${method} ${path} ${(await send(port, method, path, headers, body)).status}`,
        ).toBe(`${role} ${method} ${path} 403`);
      }
    expect(patients.remove).not.toHaveBeenCalled();
    expect(
      Object.values(families).every(
        (f) => (f as jest.Mock).mock.calls.length === 0,
      ),
    ).toBe(true);
  });

  it('S5: state changes without exact same-origin admission -> 403 and no service call', async () => {
    const t = cookie(tokens.ADMIN);
    const base = { ...t, ...admission };
    const variants: Array<[string, Record<string, string | undefined>]> = [
      ['no origin', { Origin: undefined }],
      ['origin trailing slash', { Origin: `${ORIGIN}/` }],
      ['origin http', { Origin: 'http://localhost:3001' }],
      ['origin uppercase host', { Origin: 'https://LOCALHOST:3001' }],
      ['origin null', { Origin: 'null' }],
      ['origin suffix', { Origin: `${ORIGIN}.evil.test` }],
      ['no csrf', { 'X-NINA-CSRF-Protection': undefined }],
      ['csrf 0', { 'X-NINA-CSRF-Protection': '0' }],
      ['csrf true', { 'X-NINA-CSRF-Protection': 'true' }],
      ['site cross-site', { 'Sec-Fetch-Site': 'cross-site' }],
      ['site same-site', { 'Sec-Fetch-Site': 'same-site' }],
      ['site none', { 'Sec-Fetch-Site': 'none' }],
      ['no content type', { 'Content-Type': undefined }],
      ['text/plain', { 'Content-Type': 'text/plain' }],
      ['urlencoded', { 'Content-Type': 'application/x-www-form-urlencoded' }],
      ['multipart', { 'Content-Type': 'multipart/form-data; boundary=x' }],
      ['utf-16', { 'Content-Type': 'application/json; charset=utf-16' }],
      ['merge-patch', { 'Content-Type': 'application/merge-patch+json' }],
      [
        'method override',
        { 'X-HTTP-Method-Override': 'GET', Origin: undefined },
      ],
    ];
    const targets: Array<[string, string, string]> = [
      ['POST', '/patients', patientBody],
      ['PATCH', `/patients/${PID}`, JSON.stringify({ firstName: 'X' })],
      [
        'PUT',
        `/patients/${PID}/odontogram`,
        JSON.stringify({ teethStates: { a: 1 } }),
      ],
      ['POST', '/appointments', JSON.stringify({ patientId: PID })],
      ['POST', '/encounters', JSON.stringify({ appointmentId: PID })],
    ];
    const wrong: string[] = [];
    for (const [method, path, body] of targets)
      for (const [name, change] of variants) {
        const headers = Object.fromEntries(
          Object.entries({ ...base, ...change }).filter(
            ([, v]) => v !== undefined,
          ),
        ) as Record<string, string>;
        const r = await send(port, method, path, headers, body);
        // utf-16 is rejected by the JSON body parser (400) before the guard runs.
        if (r.status !== (name === 'utf-16' ? 400 : 403))
          wrong.push(`${method} ${path} ${name} -> ${r.status}`);
      }
    expect(wrong).toEqual([]);
    expect(calls()).toBe(0);
    // Positive controls: same-origin site, charset param, case-insensitive type.
    for (const extra of [
      { 'Sec-Fetch-Site': 'same-origin' },
      { 'Content-Type': 'application/json;charset=utf-8' },
      { 'Content-Type': 'Application/JSON; Charset=UTF-8' },
    ])
      expect(
        (
          await send(
            port,
            'POST',
            '/patients',
            { ...base, ...extra },
            patientBody,
          )
        ).status,
      ).toBe(201);
  });

  it('S5: raw duplicates and lowercase method never reach a handler', async () => {
    const valid = tokens.ADMIN;
    const head = (lines: string[]) =>
      `POST /patients HTTP/1.1\r\nHost: x\r\nCookie: __Host-nina-access=${valid}\r\n${lines.join('\r\n')}\r\nContent-Length: ${patientBody.length}\r\nConnection: close\r\n\r\n${patientBody}`;
    const ok = [
      'Origin: ' + ORIGIN,
      'X-NINA-CSRF-Protection: 1',
      'Content-Type: application/json',
    ];
    expect(await raw(port, head(ok))).toBe(201);
    patients.create.mockClear();
    const observed = {
      dupOrigin: await raw(port, head([...ok, 'Origin: ' + ORIGIN])),
      dupCsrf: await raw(port, head([...ok, 'x-nina-csrf-protection: 1'])),
      dupType: await raw(port, head([...ok, 'content-type: application/json'])),
      dupSite: await raw(
        port,
        head([
          ...ok,
          'Sec-Fetch-Site: same-origin',
          'Sec-Fetch-Site: same-origin',
        ]),
      ),
      lowercase: await raw(port, head(ok).replace(/^POST/, 'post')),
    };
    expect(observed.dupOrigin).toBe(403);
    expect(observed.dupCsrf).toBe(403);
    expect(observed.dupType).toBe(403);
    expect(observed.dupSite).toBe(403);
    expect(
      observed.lowercase === 400 ||
        observed.lowercase === 0 ||
        observed.lowercase === 404,
    ).toBe(true);
    expect(patients.create).not.toHaveBeenCalled();
  });

  it('S6: @CurrentAccount returns exactly the verified session; forged request fields are ignored', async () => {
    const r = await send(
      port,
      'GET',
      '/verified-token-probe/account',
      cookie(tokens.INSTRUCTOR),
    );
    expect(r.status).toBe(200);
    const body = (JSON.parse(r.body) as { data: VerifiedAccessSession }).data;
    expect(body.account.role).toBe('INSTRUCTOR');
    expect(typeof body.sessionId).toBe('string');
    expect(Object.keys(body).sort()).toEqual(['account', 'sessionId']);
    expect(
      (await send(port, 'GET', '/verified-token-probe/account')).status,
    ).toBe(401);
    const forged: Record<string | symbol, unknown> = {
      [Symbol('nina.verifiedAccessSession')]: { forged: true },
      [Symbol.for('nina.verifiedAccessSession')]: { forged: true },
      user: { role: 'ADMIN' },
    };
    expect(verifiedSessionOf(forged)).toBeUndefined();
  });

  it('S7: POST /patients carrying isSimulated (any value) -> 400 before the service', async () => {
    const t = { ...cookie(tokens.STUDENT), ...admission };
    for (const value of [false, true, 'false', 0]) {
      const body = JSON.stringify({
        ...JSON.parse(patientBody),
        isSimulated: value,
      });
      expect((await send(port, 'POST', '/patients', t, body)).status).toBe(400);
      expect(
        (
          await send(
            port,
            'PATCH',
            `/patients/${PID}`,
            t,
            JSON.stringify({ isSimulated: value }),
          )
        ).status,
      ).toBe(400);
    }
    expect(patients.create).not.toHaveBeenCalled();
    expect(patients.update).not.toHaveBeenCalled();
  });
});

describe('unbound AppModule with a real access token', () => {
  let app: INestApplication;
  let port: number;
  beforeAll(async () => ({ app, port } = await build(false)));
  afterAll(async () => app?.close());

  it('S2: valid session cookie on every clinical route -> 401; GET / -> 200', async () => {
    const sid = randomUUID();
    const uid = randomUUID();
    accounts.set(sid, {
      id: uid,
      username: 'unb',
      role: 'ADMIN',
      authVersion: 0,
    });
    const token = (await verifier.issue(sid, uid, 0))!;
    const h = { Cookie: `__Host-nina-access=${token}`, ...admission };
    for (const [method, path, body] of [
      ['GET', '/patients', undefined],
      ['POST', '/patients', patientBody],
      ['GET', `/patients/${PID}/odontogram`, undefined],
      ['GET', '/verified-token-probe/account', undefined],
      ['POST', '/encounters', '{}'],
    ] as const)
      expect(
        `${method} ${path} ${(await send(port, method, path, h, body)).status}`,
      ).toBe(`${method} ${path} 401`);
    expect((await send(port, 'GET', '/')).status).toBe(200);
    expect(calls()).toBe(0);
  });
});
