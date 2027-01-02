import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { addDays, chileDay } from '../../common/calendar-day';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { PrismaService } from '../../prisma/prisma.service';

// The vaccination calendar over HTTP against a real PostgreSQL
// (docs/vaccination-schedule.md): opt-in like the other live specs, against a
// private loopback database that already ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

const ORIGIN = 'https://localhost:3001';

type Dose = {
  code: string;
  dose: number;
  ageMonths: number;
  dueOn: string;
  status: string;
  administeredOn: string | null;
};

/** The first day of the month `months` before today's, on a Chile clock. */
function firstOfMonthsAgo(months: number): string {
  const [year, month] = chileDay(new Date()).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 - months, 1))
    .toISOString()
    .slice(0, 10);
}

/** That many days after the birth of the ten-month-old patient. */
function daysAfterBirth(days: number): string {
  return addDays(new Date(`${firstOfMonthsAgo(10)}T00:00:00.000Z`), days);
}

suite('the vaccination calendar over HTTP against a real database', () => {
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
          rut: `vs-${run}-${seq++}`,
          firstName: 'Calendar',
          lastName: `Schedule-${run}`,
          // Ten months old: every dose up to 6 months is overdue, the ones at
          // 12 months upcoming, whatever day the spec runs.
          dateOfBirth: new Date(`${firstOfMonthsAgo(10)}T00:00:00.000Z`),
          isSimulated: true,
          ...extra,
        },
      })
    ).id;
  const register = (id: string, vaccineCode: string, day: string) =>
    call('POST', `/patients/${id}/immunizations`, {
      vaccineCode,
      dateAdministered: day,
    });
  const read = async (id: string) => {
    const answer = await call('GET', `/patients/${id}/vaccination-schedule`);
    expect(answer.status).toBe(200);
    const doses = answer.body.data.doses as Dose[];
    const pick = (code: string, dose: number) =>
      doses.find((d) => d.code === code && d.dose === dose);
    return { data: answer.body.data, doses, pick };
  };

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$executeRaw`INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES (${userId}::uuid, ${`vs.${run}`}, 'x', 'STUDENT'::"UserRole", now())`;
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

  it('shows a patient with nothing registered: the doses up to 6 months overdue, the ones at 12 months upcoming', async () => {
    const { data, doses, pick } = await read(await patient());

    expect(data).toMatchObject({ applies: true, premature: false });
    expect(doses).toHaveLength(18);
    expect(pick('BCG', 1)?.status).toBe('OVERDUE');
    expect(pick('HEXAVALENT', 3)?.status).toBe('OVERDUE');
    expect(pick('MMR', 1)?.status).toBe('UPCOMING');
    expect(pick('PCV', 3)).toMatchObject({ ageMonths: 12 });
    expect(doses.some((d) => d.status === 'DONE')).toBe(false);
  });

  it('marks as done what was registered through the API, the case of the code and the order of registration aside', async () => {
    const id = await patient();
    const [first, second, third] = [1, 60, 90].map(daysAfterBirth);
    await register(id, ' bcg ', first);
    await register(id, 'Hexavalent', third);
    const before = await read(id);
    expect(before.pick('BCG', 1)).toMatchObject({
      status: 'DONE',
      administeredOn: first,
    });
    expect(before.pick('HEXAVALENT', 1)?.status).toBe('DONE');
    expect(before.pick('HEXAVALENT', 2)?.status).toBe('OVERDUE');

    await register(id, 'HEXAVALENT', second);

    const after = await read(id);
    // The earliest registration covers the first dose, whenever it was made.
    expect(after.pick('HEXAVALENT', 1)?.administeredOn).toBe(second);
    expect(after.pick('HEXAVALENT', 2)?.administeredOn).toBe(third);
  });

  it('ignores a code of the calendar it does not know, which the registration still accepts', async () => {
    const id = await patient();
    const stored = await register(id, 'practice-vaccine', firstOfMonthsAgo(1));

    const { doses } = await read(id);

    expect(stored.status).toBe(201);
    expect(doses.some((d) => d.status === 'DONE')).toBe(false);
  });

  it('adds the pneumococcal dose at 6 months for a patient born under 37 weeks', async () => {
    const id = await patient({
      gestationalWeeksAtBirth: 30,
      gestationalDaysAtBirth: 2,
    });
    const days = [0, 59, 120].map(daysAfterBirth);
    for (const day of days) await register(id, 'PCV', day);

    const { data, doses, pick } = await read(id);

    expect(data).toMatchObject({ premature: true });
    expect(doses).toHaveLength(19);
    expect(pick('PCV', 3)).toMatchObject({
      ageMonths: 6,
      status: 'DONE',
      administeredOn: days[2],
    });
    expect(pick('PCV', 4)).toMatchObject({
      ageMonths: 12,
      status: 'UPCOMING',
    });
  });

  it('defers the BCG of a patient who weighed under 2000 g at birth, and only that dose', async () => {
    const light = await read(await patient({ birthWeightGrams: 1800 }));
    const usual = await read(await patient({ birthWeightGrams: 2000 }));
    const none = await read(await patient());

    expect(light.pick('BCG', 1)).toMatchObject({
      status: 'DEFERRED',
      administeredOn: null,
    });
    expect(usual.pick('BCG', 1)?.status).toBe('OVERDUE');
    expect(none.pick('BCG', 1)?.status).toBe('OVERDUE');
    expect(light.pick('HEPB', 1)?.status).toBe('LAPSED');
    const others = (doses: Dose[]) => doses.filter((d) => d.code !== 'BCG');
    expect(others(light.doses)).toEqual(others(usual.doses));
  });

  it('lapses the hepatitis B at birth after its 7 days, unless it was registered, and leaves the hexavalent alone', async () => {
    const lapsed = await read(await patient());
    const id = await patient();
    const late = daysAfterBirth(19);
    await register(id, 'HEPB', late);
    const given = await read(id);

    expect(lapsed.pick('HEPB', 1)).toMatchObject({
      status: 'LAPSED',
      administeredOn: null,
    });
    expect(lapsed.pick('HEXAVALENT', 1)?.status).toBe('OVERDUE');
    expect(given.pick('HEPB', 1)).toMatchObject({
      status: 'DONE',
      administeredOn: late,
    });
  });

  it('marks the BCG done when it is registered, whatever the birth weight', async () => {
    const id = await patient({ birthWeightGrams: 1800 });
    const dayOne = daysAfterBirth(1);
    await register(id, 'BCG', dayOne);

    const { pick } = await read(id);

    expect(pick('BCG', 1)).toMatchObject({
      status: 'DONE',
      administeredOn: dayOne,
    });
  });

  it('reads a passive patient, which takes no lock', async () => {
    const id = await patient({
      status: 'PASSIVE',
      statusChangedAt: new Date(),
    });

    const { data } = await read(id);

    expect(data.applies).toBe(true);
  });

  it('does not apply to a patient of 6 years or more', async () => {
    const id = await patient({
      dateOfBirth: new Date(`${firstOfMonthsAgo(80)}T00:00:00.000Z`),
    });

    const { data } = await read(id);

    expect(data).toEqual({ applies: false, premature: false, doses: [] });
  });

  it('answers 404 PATIENT_NOT_FOUND for a real patient and for one that does not exist', async () => {
    const real = await patient({ isSimulated: false });

    for (const id of [real, randomUUID()]) {
      const answer = await call('GET', `/patients/${id}/vaccination-schedule`);
      expect(answer.status).toBe(404);
      expect(answer.body.error).toMatchObject({ code: 'PATIENT_NOT_FOUND' });
    }
  });
});
