import { Controller, Get, type INestApplication } from '@nestjs/common';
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
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { FamiliesService } from '../../families/families.service';
import { PatientsService } from '../../patients/patients.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AppointmentsService } from '../appointments/appointments.service';
import { EncountersService } from '../encounters/encounters.service';
import { OdontogramService } from '../odontogram/odontogram.service';
import type { VerifiedAccessSession } from './access-credential.service';
import { CLINICAL_ROLES, CurrentAccount, Roles } from './access-boundary';
import { BrowserRequestPolicy } from './browser-request-policy';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '3dfc6dbf-c6f9-478b-b7dc-ff6d9a622137';

function session(role: 'ADMIN' | 'INSTRUCTOR' | 'STUDENT') {
  return {
    sessionId: '0f8fad5b-d9cb-469f-a165-70867728950e',
    account: {
      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      username: `${role.toLowerCase()}-account`,
      role,
      authVersion: 0,
    },
  } satisfies VerifiedAccessSession;
}

// Cookie values must look like a JWT to pass the existing cookie reader.
const TOKENS = {
  admin: 'admin.access.token',
  instructor: 'instructor.access.token',
  student: 'student.access.token',
  revoked: 'revoked.access.token',
  failing: 'failing.access.token',
} as const;
const SESSIONS = new Map<string, VerifiedAccessSession>([
  [TOKENS.admin, session('ADMIN')],
  [TOKENS.instructor, session('INSTRUCTOR')],
  [TOKENS.student, session('STUDENT')],
]);

@Controller('boundary-probe')
class BoundaryProbeController {
  @Get('account')
  @Roles(...CLINICAL_ROLES)
  account(@CurrentAccount() current: VerifiedAccessSession) {
    return current;
  }

  @Get('undecorated')
  undecorated() {
    return { reached: true };
  }
}

describe('access boundary with verified browser sessions', () => {
  const verifier = {
    verifySession: jest.fn(async (token: unknown) => {
      if (token === TOKENS.failing) throw new Error('database unavailable');
      return typeof token === 'string' ? (SESSIONS.get(token) ?? null) : null;
    }),
  };
  const clinical = {
    create: jest.fn(async () => ({ id: ID })),
    findAll: jest.fn(async () => []),
    findOne: jest.fn(async () => ({ id: ID })),
    update: jest.fn(async () => ({ id: ID })),
    remove: jest.fn(async () => ({ id: ID })),
    reserve: jest.fn(async () => ({ id: ID })),
    getCurrent: jest.fn(async () => ({ id: ID })),
    replaceCurrent: jest.fn(async () => ({ id: ID })),
    getVersions: jest.fn(async () => []),
  };
  let app: INestApplication;
  let url: string;

  beforeAll(async () => {
    const builder = Test.createTestingModule({
      imports: [
        AppModule.withAccessBoundary(() => ({
          verifier,
          admission: new BrowserRequestPolicy(ORIGIN),
        })),
      ],
      controllers: [BoundaryProbeController],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider('APPOINTMENT_REDIS')
      .useValue({ isOpen: false });
    for (const service of [
      PatientsService,
      FamiliesService,
      AppointmentsService,
      EncountersService,
      OdontogramService,
    ]) {
      builder.overrideProvider(service).useValue(clinical);
    }
    const module = await builder.compile();
    app = module.createNestApplication({ logger: false });
    app.use((request: Request, _response: Response, next: NextFunction) => {
      // Identity attached by an untrusted earlier middleware must not count.
      (request as Request & { user: unknown }).user = session('ADMIN').account;
      next();
    });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  beforeEach(() => jest.clearAllMocks());
  afterAll(async () => app?.close());

  function call(
    method: string,
    path: string,
    options: {
      token?: string;
      body?: unknown;
      headers?: Record<string, string>;
    } = {},
  ) {
    const headers: Record<string, string> = {
      ...(options.token
        ? { cookie: `__Host-nina-access=${options.token}` }
        : {}),
      ...(method === 'GET' || method === 'HEAD'
        ? {}
        : {
            origin: ORIGIN,
            'x-nina-csrf-protection': '1',
            ...(options.body === undefined
              ? {}
              : { 'content-type': 'application/json' }),
          }),
      ...options.headers,
    };
    return fetch(`${url}${path}`, {
      method,
      headers,
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
    });
  }

  const patientBody = {
    rut: '11.111.111-1',
    firstName: 'Practice',
    lastName: 'Patient',
    dateOfBirth: '1990-01-01',
    sex: 'FEMALE' as const,
    healthInsurance: 'NONE' as const,
  };
  const clinicalRoutes: Array<[string, string, unknown, number]> = [
    ['GET', '/patients', undefined, 200],
    ['GET', `/patients/${ID}`, undefined, 200],
    ['POST', '/patients', patientBody, 201],
    ['PATCH', `/patients/${ID}`, { firstName: 'Edited' }, 200],
    [
      'POST',
      '/appointments',
      {
        patientId: ID,
        professionalId: '00000000-0000-4000-8000-000000000001',
        startTime: '2026-12-14T10:00:00Z',
        endTime: '2026-12-14T10:30:00Z',
        status: 'PENDING',
      },
      201,
    ],
    ['POST', '/encounters', { appointmentId: ID, status: 'IN_PROGRESS' }, 201],
    ['GET', `/patients/${ID}/odontogram`, undefined, 200],
    ['PUT', `/patients/${ID}/odontogram`, { teethStates: { tooth: 1 } }, 200],
    ['GET', `/patients/${ID}/odontogram/history`, undefined, 200],
  ];

  describe('authentication (S1)', () => {
    it('answers 401 to a request without a session cookie', async () => {
      const response = await call('GET', '/patients');
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        error: {
          statusCode: 401,
          code: 'UNAUTHORIZED',
          message: 'Unauthorized',
        },
      });
      expect(verifier.verifySession).not.toHaveBeenCalled();
      expect(clinical.findAll).not.toHaveBeenCalled();
    });

    it.each([
      ['a revoked or expired session', TOKENS.revoked],
      ['a verifier failure', TOKENS.failing],
    ])('answers 401 to %s', async (_label, token) => {
      const response = await call('GET', '/patients', { token });
      expect(response.status).toBe(401);
      expect(verifier.verifySession).toHaveBeenCalledWith(token);
      expect(clinical.findAll).not.toHaveBeenCalled();
    });

    it('answers 401 to a malformed or duplicated session cookie', async () => {
      for (const cookie of [
        '__Host-nina-access=not-a-jwt',
        `__Host-nina-access=${TOKENS.admin}; __Host-nina-access=${TOKENS.admin}`,
      ]) {
        const response = await call('GET', '/patients', {
          headers: { cookie },
        });
        expect(response.status).toBe(401);
      }
      expect(verifier.verifySession).not.toHaveBeenCalled();
    });

    it('ignores identity attached by earlier middleware and bearer headers', async () => {
      const response = await call('GET', '/patients', {
        headers: { authorization: `Bearer ${TOKENS.admin}` },
      });
      expect(response.status).toBe(401);
      expect(clinical.findAll).not.toHaveBeenCalled();
    });
  });

  describe('roles (S4) over every clinical route', () => {
    it.each(clinicalRoutes)(
      'admits every role to %s %s',
      async (method, path, body, status) => {
        for (const token of [TOKENS.admin, TOKENS.instructor, TOKENS.student]) {
          const response = await call(method, path, { token, body });
          expect(response.status).toBe(status);
        }
      },
    );

    it.each([
      ['DELETE', `/patients/${ID}`, undefined],
      ['GET', '/families', undefined],
      ['GET', `/families/${ID}`, undefined],
      ['POST', '/families', { code: 'F-1', address: 'A', socialRiskLevel: 1 }],
      ['PATCH', `/families/${ID}`, { address: 'B' }],
      ['DELETE', `/families/${ID}`, undefined],
    ])(
      'keeps %s %s denied for authenticated accounts (D7, D8)',
      async (method, path, body) => {
        const response = await call(method, path, {
          token: TOKENS.admin,
          body,
        });
        expect(response.status).toBe(403);
        for (const operation of Object.values(clinical)) {
          expect(operation).not.toHaveBeenCalled();
        }
      },
    );
  });

  describe('fail-closed defaults (S2) and current account (S6)', () => {
    it('denies a route without @Roles or @Public', async () => {
      expect((await call('GET', '/boundary-probe/undecorated')).status).toBe(
        401,
      );
      expect(
        (
          await call('GET', '/boundary-probe/undecorated', {
            token: TOKENS.student,
          })
        ).status,
      ).toBe(403);
    });

    it('exposes the verified session to handlers', async () => {
      const response = await call('GET', '/boundary-probe/account', {
        token: TOKENS.instructor,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ data: session('INSTRUCTOR') });
    });
  });

  describe('state-changing admission (S5)', () => {
    it.each([
      ['without the protection marker', { 'x-nina-csrf-protection': '' }],
      ['from another origin', { origin: 'https://untrusted.invalid' }],
      ['as cross-site fetch', { 'sec-fetch-site': 'cross-site' }],
      [
        'as a form submission',
        { 'content-type': 'application/x-www-form-urlencoded' },
      ],
    ])('answers 403 to a POST %s', async (_label, headers) => {
      const response = await call('POST', '/patients', {
        token: TOKENS.admin,
        body: patientBody,
        headers,
      });
      expect(response.status).toBe(403);
      expect(clinical.create).not.toHaveBeenCalled();
    });

    it('does not require admission headers for reads', async () => {
      const response = await call('GET', '/patients', {
        token: TOKENS.student,
        headers: { origin: 'https://untrusted.invalid' },
      });
      expect(response.status).toBe(200);
    });
  });

  describe('simulated-only patients (S7)', () => {
    it('rejects a client-supplied isSimulated before service work', async () => {
      for (const isSimulated of [false, true]) {
        const response = await call('POST', '/patients', {
          token: TOKENS.student,
          body: { ...patientBody, isSimulated },
        });
        expect(response.status).toBe(400);
      }
      const edit = await call('PATCH', `/patients/${ID}`, {
        token: TOKENS.student,
        body: { isSimulated: false },
      });
      expect(edit.status).toBe(400);
      expect(clinical.create).not.toHaveBeenCalled();
      expect(clinical.update).not.toHaveBeenCalled();
    });
  });

  describe('public health route (S3)', () => {
    it('keeps GET / public and HEAD / denied', async () => {
      expect((await call('GET', '/')).status).toBe(200);
      expect((await call('HEAD', '/')).status).toBe(401);
      expect(verifier.verifySession).not.toHaveBeenCalled();
    });
  });
});
