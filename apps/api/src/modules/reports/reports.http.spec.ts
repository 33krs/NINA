import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { PatientReportsService } from './patient-reports.service';
import { ReportsService } from './reports.service';

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';
const ID = '00000000-0000-4000-8000-0000000000a1';
const PERIOD = 'from=2026-01-01&to=2026-01-31';

describe('reports over HTTP (the service is a double)', () => {
  const service = {
    dispatched: jest.fn<(...args: unknown[]) => Promise<unknown>>(
      async () => [],
    ),
    balance: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => []),
    valued: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => []),
    hourly: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => []),
    paper: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => []),
    movements: jest.fn<(...args: unknown[]) => Promise<unknown>>(
      async () => [],
    ),
  };
  const patients = {
    ges: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => []),
    sentinel: jest.fn<(...args: unknown[]) => Promise<unknown>>(async () => []),
    monitoredPatients: jest.fn<(...args: unknown[]) => Promise<unknown>>(
      async () => [],
    ),
    ageDiagnosis: jest.fn<(...args: unknown[]) => Promise<unknown>>(
      async () => [],
    ),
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
      .useValue({})
      .overrideProvider(ReportsService)
      .useValue(service)
      .overrideProvider(PatientReportsService)
      .useValue(patients)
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

  const status = async (role: string | null, path: string) =>
    (
      await fetch(`${url}${path}`, {
        headers: {
          origin: ORIGIN,
          ...(role ? { cookie: `__Host-nina-access=t.${role}.x` } : {}),
        },
      })
    ).status;

  describe.each([
    'dispatched',
    'movements',
    'balance',
    'valued',
    'hourly',
    'paper',
  ] as const)('%s', (report) => {
    const path = `/reports/${report}`;

    it.each(['ADMIN', 'INSTRUCTOR', 'STUDENT'])(
      'shows %s the report',
      async (role) => {
        expect(await status(role, `${path}?${PERIOD}`)).toBe(200);
      },
    );

    it.each([
      ['nobody signed in', null, 401],
      ['another role', 'OTHER', 403],
    ])('refuses %s', async (_label, role, expected) => {
      service[report].mockClear();

      expect(await status(role, `${path}?${PERIOD}`)).toBe(expected);
      expect(service[report]).not.toHaveBeenCalled();
    });

    it.each([
      ['no period', ''],
      ['half a period', 'from=2026-01-01'],
      ['a day that does not exist', 'from=2026-02-30&to=2026-03-01'],
      ['a year out of range', 'from=2026-01-01&to=9999-12-31'],
      ['an unknown filter', `${PERIOD}&page=2`],
    ])('refuses %s', async (_label, query) => {
      service[report].mockClear();

      expect(await status('STUDENT', `${path}?${query}`)).toBe(400);
      expect(service[report]).not.toHaveBeenCalled();
    });
  });

  it('asks movements for the type of the address', async () => {
    service.movements.mockClear();

    await status('STUDENT', `/reports/movements?${PERIOD}&type=WASTE`);

    expect(service.movements).toHaveBeenCalledWith({
      from: '2026-01-01',
      to: '2026-01-31',
      type: 'WASTE',
    });
    expect(await status('STUDENT', `/reports/movements?${PERIOD}&type=X`)).toBe(
      400,
    );
    expect(
      await status('STUDENT', `/reports/dispatched?${PERIOD}&type=WASTE`),
    ).toBe(400);
  });

  it('asks the balance for the warehouse of the address', async () => {
    const warehouseId = '00000000-0000-4000-8000-000000000001';
    service.balance.mockClear();

    await status(
      'STUDENT',
      `/reports/balance?${PERIOD}&warehouseId=${warehouseId}`,
    );

    expect(service.balance).toHaveBeenCalledWith({
      from: '2026-01-01',
      to: '2026-01-31',
      warehouseId,
    });
    expect(
      await status('STUDENT', `/reports/balance?${PERIOD}&warehouseId=x`),
    ).toBe(400);
    expect(
      await status(
        'STUDENT',
        `/reports/valued?${PERIOD}&warehouseId=${warehouseId}`,
      ),
    ).toBe(400);
  });

  describe.each([
    ['sentinel', 'sentinel'],
    ['monitored-patients', 'monitoredPatients'],
    ['age-diagnosis', 'ageDiagnosis'],
  ] satisfies [string, 'sentinel' | 'monitoredPatients' | 'ageDiagnosis'][])(
    '%s',
    (route, method) => {
      const path = `/reports/${route}`;

      it('shows every clinical role the report of the period', async () => {
        patients[method].mockClear();

        for (const role of ['ADMIN', 'INSTRUCTOR', 'STUDENT'])
          expect(await status(role, `${path}?${PERIOD}`)).toBe(200);
        expect(patients[method]).toHaveBeenLastCalledWith({
          from: '2026-01-01',
          to: '2026-01-31',
        });
      });

      it.each([
        ['nobody signed in', null, PERIOD, 401],
        ['another role', 'OTHER', PERIOD, 403],
        ['no period', 'STUDENT', '', 400],
        ['an unknown filter', 'STUDENT', `${PERIOD}&page=2`, 400],
      ])('refuses %s', async (_label, role, query, expected) => {
        patients[method].mockClear();

        expect(await status(role, `${path}?${query}`)).toBe(expected);
        expect(patients[method]).not.toHaveBeenCalled();
      });
    },
  );

  describe('chronic GES patients', () => {
    it('shows every clinical role the report of today', async () => {
      for (const role of ['ADMIN', 'INSTRUCTOR', 'STUDENT'])
        expect(await status(role, '/reports/ges')).toBe(200);
    });

    it.each([
      ['nobody signed in', null, 401],
      ['another role', 'OTHER', 403],
    ])('refuses %s', async (_label, role, expected) => {
      patients.ges.mockClear();

      expect(await status(role, '/reports/ges')).toBe(expected);
      expect(patients.ges).not.toHaveBeenCalled();
    });
  });
});
