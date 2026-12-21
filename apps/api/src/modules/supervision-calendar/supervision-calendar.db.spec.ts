import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { chileDay } from '../../common/calendar-day';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { PrismaService } from '../../prisma/prisma.service';

// The health supervision calendar over HTTP against a real PostgreSQL
// (docs/supervision-calendar.md): opt-in like the other live specs, against a
// private loopback database that already ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

const ORIGIN = 'https://localhost:3001';

type Control = {
  code: string;
  kind: string;
  periodFrom: string;
  periodTo: string;
  lateTo: string | null;
  status: string;
};

/** The first day of the month `months` before today's, on a Chile clock. */
function firstOfMonthsAgo(months: number): string {
  const [year, month] = chileDay(new Date()).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 - months, 1))
    .toISOString()
    .slice(0, 10);
}

suite(
  'the health supervision calendar over HTTP against a real database',
  () => {
    const run = randomUUID().slice(0, 8);
    const userId = randomUUID();
    let app: INestApplication;
    let prisma: PrismaService;
    let base: string;
    let seq = 0;

    const call = async (method: string, path: string, body?: unknown) => {
      const response = await globalThis.fetch(`${base}${path}`, {
        method,
        headers: {
          cookie: '__Host-nina-access=STUDENT.access.token',
          origin: ORIGIN,
          'x-nina-csrf-protection': '1',
          'content-type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      return {
        status: response.status,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        body: (text ? JSON.parse(text) : {}) as any,
      };
    };
    const patient = async (extra: Record<string, unknown> = {}) =>
      (
        await prisma.patient.create({
          data: {
            rut: `sc-${run}-${seq++}`,
            firstName: 'Calendar',
            lastName: `Supervision-${run}`,
            // Ten months old: the 6 month control is closed, the 8 month one late
            // and the 12 month one upcoming, whatever day the spec runs.
            dateOfBirth: new Date(`${firstOfMonthsAgo(10)}T00:00:00.000Z`),
            isSimulated: true,
            ...extra,
          },
        })
      ).id;
    const read = async (id: string) => {
      const answer = await call('GET', `/patients/${id}/supervision-calendar`);
      expect(answer.status).toBe(200);
      const controls = answer.body.data.controls as Control[];
      const status = (code: string) =>
        controls.find((c) => c.code === code)?.status;
      return { data: answer.body.data, controls, status };
    };

    beforeAll(async () => {
      prisma = new PrismaService({ datasourceUrl: url });
      await prisma.$executeRaw`INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES (${userId}::uuid, ${`sc.${run}`}, 'x', 'STUDENT'::"UserRole", now())`;
      const moduleRef = await Test.createTestingModule({
        imports: [
          AppModule.withAccessBoundary(() => ({
            verifier: {
              verifySession: async (value: unknown) =>
                String(value).startsWith('STUDENT')
                  ? ({
                      sessionId: randomUUID(),
                      account: {
                        id: userId,
                        username: 'student',
                        role: 'STUDENT',
                        authVersion: 0,
                      },
                    } as never)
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
        .compile();
      app = moduleRef.createNestApplication({ logger: false });
      await app.listen(0, '127.0.0.1');
      base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    });
    afterAll(async () => {
      await app?.close();
      await prisma?.$disconnect();
    });

    it('shows a patient of 10 months: the 6 month control closed, the 8 month one late, the 12 month one upcoming', async () => {
      const { data, controls, status } = await read(await patient());

      expect(data.applies).toBe(true);
      expect(controls).toHaveLength(19);
      expect(status('CONTROL_DYAD')).toBe('CLOSED');
      expect(status('NUTRITION_5M')).toBe('CLOSED');
      expect(status('CONTROL_6M')).toBe('CLOSED');
      expect(status('CONTROL_8M')).toBe('LATE');
      expect(status('CONTROL_12M')).toBe('UPCOMING');
      expect(status('CONTROL_9Y')).toBe('UPCOMING');
      // No record is read: the states are only about the periods.
      expect(new Set(controls.map((c) => c.status))).toEqual(
        new Set(['CLOSED', 'LATE', 'UPCOMING']),
      );
    });

    it('answers the periods from the stored date of birth', async () => {
      const id = await patient({
        dateOfBirth: new Date('2026-01-15T00:00:00.000Z'),
      });

      const { controls } = await read(id);

      expect(controls.find((c) => c.code === 'CONTROL_2M')).toMatchObject({
        kind: 'CONTROL',
        periodFrom: '2026-03-08',
        periodTo: '2026-03-25',
        lateTo: '2026-04-04',
      });
    });

    it('puts a patient of 9 years and a half in the period of the 9 year control', async () => {
      const { data, status } = await read(
        await patient({
          dateOfBirth: new Date(`${firstOfMonthsAgo(114)}T00:00:00.000Z`),
        }),
      );

      expect(data.applies).toBe(true);
      expect(status('CONTROL_9Y')).toBe('IN_PERIOD');
      expect(status('CONTROL_8Y')).toBe('CLOSED');
    });

    it('reads a passive patient, which takes no lock', async () => {
      const id = await patient({
        status: 'PASSIVE',
        statusChangedAt: new Date(),
      });

      const { data } = await read(id);

      expect(data.applies).toBe(true);
    });

    it('does not apply to a patient past 9 years 11 months 29 days', async () => {
      const id = await patient({
        dateOfBirth: new Date(`${firstOfMonthsAgo(125)}T00:00:00.000Z`),
      });

      const { data } = await read(id);

      expect(data).toEqual({ applies: false, controls: [] });
    });

    it('answers 404 PATIENT_NOT_FOUND for a real patient and for one that does not exist', async () => {
      const real = await patient({ isSimulated: false });

      for (const id of [real, randomUUID()]) {
        const answer = await call(
          'GET',
          `/patients/${id}/supervision-calendar`,
        );
        expect(answer.status).toBe(404);
        expect(answer.body.error).toMatchObject({ code: 'PATIENT_NOT_FOUND' });
      }
    });
  },
);
