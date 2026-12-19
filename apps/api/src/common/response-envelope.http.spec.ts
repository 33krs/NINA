import {
  ConflictException,
  Controller,
  Get,
  Logger,
  NotFoundException,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../app.module';
import { FamiliesService } from '../families/families.service';
import { PatientsService } from '../patients/patients.service';
import { PrismaService } from '../prisma/prisma.service';
import { AppointmentsService } from '../modules/appointments/appointments.service';
import { EncountersService } from '../modules/encounters/encounters.service';
import { OdontogramService } from '../modules/odontogram/odontogram.service';
import type { VerifiedAccessSession } from '../modules/auth/access-credential.service';
import { CLINICAL_ROLES, Roles } from '../modules/auth/access-boundary';
import { BrowserRequestPolicy } from '../modules/auth/browser-request-policy';
import { paginated } from './paginated';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '3dfc6dbf-c6f9-478b-b7dc-ff6d9a622137';
const ADMIN = 'admin.access.token';
const STUDENT = 'student.access.token';

function session(role: 'ADMIN' | 'STUDENT'): VerifiedAccessSession {
  return {
    sessionId: '0f8fad5b-d9cb-469f-a165-70867728950e',
    account: {
      id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
      username: `${role.toLowerCase()}-account`,
      role,
      authVersion: 0,
    },
  };
}

@Controller('envelope-probe')
class EnvelopeProbeController {
  @Get('page')
  @Roles(...CLINICAL_ROLES)
  page() {
    return paginated([{ id: 1 }], { total: 41, page: 2, pageSize: 1 });
  }

  @Get('empty')
  @Roles(...CLINICAL_ROLES)
  empty() {
    return undefined;
  }

  @Get('coded')
  @Roles(...CLINICAL_ROLES)
  coded() {
    throw new ConflictException({
      code: 'APPOINTMENT_SLOT_TAKEN',
      message: 'Exact slot is already reserved',
    });
  }
}

describe('response envelope over the real application module', () => {
  const verifier = {
    verifySession: jest.fn(async (token: unknown) =>
      token === ADMIN
        ? session('ADMIN')
        : token === STUDENT
          ? session('STUDENT')
          : null,
    ),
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
      controllers: [EnvelopeProbeController],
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
    app = (await builder.compile()).createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => app?.close());

  function call(
    method: string,
    path: string,
    options: { token?: string; body?: string } = {},
  ) {
    return fetch(`${url}${path}`, {
      method,
      headers: {
        ...(options.token
          ? { cookie: `__Host-nina-access=${options.token}` }
          : {}),
        ...(method === 'GET'
          ? {}
          : {
              origin: ORIGIN,
              'x-nina-csrf-protection': '1',
              'content-type': 'application/json',
            }),
      },
      ...(options.body === undefined ? {} : { body: options.body }),
    });
  }

  const patient = {
    rut: '11.111.111-1',
    firstName: 'Practice',
    lastName: 'Patient',
    dateOfBirth: '1990-01-01',
    sex: 'FEMALE' as const,
    healthInsurance: 'NONE' as const,
  };

  describe('success bodies (S1, S2)', () => {
    it.each([
      ['GET', '/', undefined, 200, { status: 'ok', name: 'NINA API' }],
      ['GET', '/patients', undefined, 200, []],
      ['GET', `/patients/${ID}`, undefined, 200, { id: ID }],
      ['POST', '/patients', JSON.stringify(patient), 201, { id: ID }],
      ['PATCH', `/patients/${ID}`, '{"firstName":"Edited"}', 200, { id: ID }],
      ['GET', `/patients/${ID}/odontogram`, undefined, 200, { id: ID }],
      [
        'PUT',
        `/patients/${ID}/odontogram`,
        '{"teethStates":{"tooth":1}}',
        200,
        { id: ID },
      ],
      ['GET', `/patients/${ID}/odontogram/history`, undefined, 200, []],
    ])('wraps %s %s in data', async (method, path, body, status, data) => {
      const response = await call(method, path, {
        token: ADMIN,
        ...(body === undefined ? {} : { body }),
      });
      expect(response.status).toBe(status);
      expect(response.headers.get('content-type')).toMatch(
        /^application\/json/,
      );
      expect(await response.json()).toEqual({ data });
    });

    it('answers the public health route without a session', async () => {
      const response = await call('GET', '/');
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        data: { status: 'ok', name: 'NINA API' },
      });
    });

    it('answers data null for a handler that returns nothing', async () => {
      const response = await call('GET', '/envelope-probe/empty', {
        token: ADMIN,
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ data: null });
    });

    it('adds meta for a paginated collection', async () => {
      const response = await call('GET', '/envelope-probe/page', {
        token: ADMIN,
      });
      expect(await response.json()).toEqual({
        data: [{ id: 1 }],
        meta: { total: 41, page: 2, pageSize: 1 },
      });
    });
  });

  describe('error bodies (S3, S4, S5, S6)', () => {
    async function expectError(
      response: Awaited<ReturnType<typeof fetch>>,
      status: number,
      code: string,
      message: string | RegExp,
    ) {
      expect(response.status).toBe(status);
      expect(response.headers.get('content-type')).toMatch(
        /^application\/json/,
      );
      const body = (await response.json()) as {
        error: { statusCode: number; code: string; message: string };
      };
      expect(Object.keys(body)).toEqual(['error']);
      expect(Object.keys(body.error).sort()).toEqual([
        'code',
        'message',
        'statusCode',
      ]);
      expect(body.error.statusCode).toBe(status);
      expect(body.error.code).toBe(code);
      if (typeof message === 'string') expect(body.error.message).toBe(message);
      else expect(body.error.message).toMatch(message);
    }

    it('wraps the guard 401 and 403', async () => {
      await expectError(
        await call('GET', '/patients'),
        401,
        'UNAUTHORIZED',
        'Unauthorized',
      );
      await expectError(
        await call('DELETE', `/patients/${ID}`, { token: STUDENT }),
        403,
        'FORBIDDEN',
        'Forbidden',
      );
      expect(clinical.remove).not.toHaveBeenCalled();
    });

    it('wraps ValidationPipe failures with per-field details', async () => {
      const response = await call('POST', '/patients', {
        token: ADMIN,
        body: JSON.stringify({ ...patient, isSimulated: false }),
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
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
      });
      expect(clinical.create).not.toHaveBeenCalled();
    });

    it('lists one detail per violation, matching the joined message', async () => {
      const response = await call('POST', '/patients', {
        token: ADMIN,
        body: JSON.stringify({ firstName: 7 }),
      });
      const { error } = (await response.json()) as {
        error: {
          message: string;
          details: Array<{ field: string; message: string }>;
        };
      };
      expect(response.status).toBe(400);
      expect(error.details.length).toBeGreaterThan(1);
      expect(new Set(error.details.map((detail) => detail.field))).toEqual(
        new Set([
          'rut',
          'sex',
          'healthInsurance',
          'firstName',
          'lastName',
          'dateOfBirth',
        ]),
      );
      expect(error.message).toBe(
        error.details.map((detail) => detail.message).join('; '),
      );
      expect(clinical.create).not.toHaveBeenCalled();
    });

    it('wraps a path-parameter failure', async () => {
      await expectError(
        await call('GET', '/patients/not-a-uuid', { token: ADMIN }),
        400,
        'BAD_REQUEST',
        'Validation failed (uuid is expected)',
      );
    });

    it('keeps the code and message of a domain error', async () => {
      await expectError(
        await call('GET', '/envelope-probe/coded', { token: ADMIN }),
        409,
        'APPOINTMENT_SLOT_TAKEN',
        'Exact slot is already reserved',
      );
      clinical.findOne.mockRejectedValueOnce(
        new NotFoundException({
          code: 'PATIENT_NOT_FOUND',
          message: `Patient with id ${ID} was not found`,
        }),
      );
      await expectError(
        await call('GET', `/patients/${ID}`, { token: ADMIN }),
        404,
        'PATIENT_NOT_FOUND',
        `Patient with id ${ID} was not found`,
      );
    });

    it('hides an unexpected failure and logs it', async () => {
      const log = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      clinical.findAll.mockRejectedValueOnce(
        new Error('secret database detail'),
      );
      const response = await call('GET', '/patients', { token: ADMIN });
      expect(JSON.stringify(await response.clone().json())).not.toContain(
        'secret',
      );
      await expectError(
        response,
        500,
        'INTERNAL_SERVER_ERROR',
        'Internal server error',
      );
      expect(log).toHaveBeenCalledTimes(1);
    });

    it('wraps malformed JSON, with or without a session', async () => {
      for (const token of [ADMIN, undefined]) {
        await expectError(
          await call('POST', '/patients', {
            ...(token ? { token } : {}),
            body: '{"rut":',
          }),
          400,
          'BAD_REQUEST',
          /JSON/,
        );
      }
      expect(clinical.create).not.toHaveBeenCalled();
    });

    it('wraps an oversized body', async () => {
      await expectError(
        await call('POST', '/patients', {
          token: ADMIN,
          body: JSON.stringify({ ...patient, firstName: 'x'.repeat(300_000) }),
        }),
        413,
        'PAYLOAD_TOO_LARGE',
        'Payload Too Large',
      );
    });

    it('wraps an unknown route', async () => {
      await expectError(
        await call('GET', '/no-such-route', { token: ADMIN }),
        404,
        'NOT_FOUND',
        'Cannot GET /no-such-route',
      );
    });
  });
});
