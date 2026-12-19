import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../app.module';
import { BrowserRequestPolicy } from '../modules/auth/browser-request-policy';
import { PrismaService } from '../prisma/prisma.service';

// Opt-in like patient-passive-http.db.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The whole application answers over HTTP
// on the real schema, so what a client reads back is what Patient_gestationalAge_check
// let through (docs/patient-gestational-age.md, S1, S3, S6).
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';

interface Body {
  data?: Record<string, unknown> & { payloadRNI?: { patient: object } };
  error?: { code: string; details?: { field: string; message: string }[] };
}

suite('patient gestational age over HTTP against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const userId = randomUUID();
  let app: INestApplication;
  let prisma: PrismaService;
  let base: string;
  let seq = 0;

  const call = async (method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        cookie: '__Host-nina-access=STUDENT.access.token',
        origin: ORIGIN,
        'x-nina-csrf-protection': '1',
        'content-type': 'application/json',
      },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? {}) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: (text ? JSON.parse(text) : {}) as Body,
    };
  };
  const person = (extra: Record<string, unknown> = {}) => ({
    rut: `ga-${run}-${seq++}`,
    firstName: 'Gestation',
    lastName: `Http-${run}`,
    dateOfBirth: '2026-09-01',
    sex: 'FEMALE',
    healthInsurance: 'NONE',
    ...extra,
  });
  const create = async (extra: Record<string, unknown> = {}) => {
    const result = await call('POST', '/patients', person(extra));
    expect(result.status).toBe(201);
    return result.body.data as Record<string, unknown> & { id: string };
  };
  /** The whole stored row, so "left as it was" includes updatedAt. */
  const stored = async (id: string) =>
    (
      await prisma.$queryRaw<{ row: string }[]>`
        SELECT t::text AS row FROM "Patient" t WHERE id = ${id}`
    )[0].row;
  const pair = (patient: Record<string, unknown>) => [
    patient.gestationalWeeksAtBirth,
    patient.gestationalDaysAtBirth,
  ];

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$executeRaw`INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES (${userId}::uuid, ${`ga.http.${run}`}, 'x', 'STUDENT'::"UserRole", now())`;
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
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it.each([
    [22, 0],
    [44, 6],
    [36, 6],
    [37, 0],
  ])('stores %i+%i and every read answers it', async (weeks, days) => {
    const patient = await create({
      gestationalWeeksAtBirth: weeks,
      gestationalDaysAtBirth: days,
    });
    expect(pair(patient)).toEqual([weeks, days]);
    const one = await call('GET', `/patients/${patient.id}`);
    expect(pair(one.body.data!)).toEqual([weeks, days]);
    const listed = await call('GET', `/patients?search=${patient.rut}`);
    expect(
      (listed.body.data as unknown as Record<string, unknown>[]).map(pair),
    ).toEqual([[weeks, days]]);
  });

  it('answers null in both fields, as keys, for a patient without a gestational age', async () => {
    const patient = await create();
    expect(patient).toHaveProperty('gestationalWeeksAtBirth', null);
    expect(patient).toHaveProperty('gestationalDaysAtBirth', null);
  });

  it.each([
    [{ gestationalWeeksAtBirth: 30 }, ['gestationalDaysAtBirth']],
    [{ gestationalDaysAtBirth: 3 }, ['gestationalWeeksAtBirth']],
    [
      { gestationalWeeksAtBirth: 21, gestationalDaysAtBirth: 0 },
      ['gestationalWeeksAtBirth'],
    ],
    [
      { gestationalWeeksAtBirth: 45, gestationalDaysAtBirth: 0 },
      ['gestationalWeeksAtBirth'],
    ],
    [
      { gestationalWeeksAtBirth: 30, gestationalDaysAtBirth: 7 },
      ['gestationalDaysAtBirth'],
    ],
    [
      { gestationalWeeksAtBirth: 30, gestationalDaysAtBirth: -1 },
      ['gestationalDaysAtBirth'],
    ],
    [
      { gestationalWeeksAtBirth: 30.5, gestationalDaysAtBirth: 0 },
      ['gestationalWeeksAtBirth'],
    ],
    [
      { gestationalWeeksAtBirth: '30', gestationalDaysAtBirth: 0 },
      ['gestationalWeeksAtBirth'],
    ],
    [
      { gestationalWeeksAtBirth: null, gestationalDaysAtBirth: null },
      ['gestationalWeeksAtBirth', 'gestationalDaysAtBirth'],
    ],
  ])(
    'refuses %j on creation with 400 VALIDATION_FAILED and writes nothing',
    async (extra, fields) => {
      const input = person(extra);
      const refused = await call('POST', '/patients', input);
      expect(refused.status).toBe(400);
      expect(refused.body.error?.code).toBe('VALIDATION_FAILED');
      expect([
        ...new Set(refused.body.error?.details?.map((detail) => detail.field)),
      ]).toEqual(fields);
      const rows = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM "Patient" WHERE rut = ${input.rut}`;
      expect(rows[0].n).toBe(0);
    },
  );

  it('edits it, never clears it, and an edit that does not mention it keeps it', async () => {
    const patient = await create({
      gestationalWeeksAtBirth: 32,
      gestationalDaysAtBirth: 4,
    });
    const rename = await call('PATCH', `/patients/${patient.id}`, {
      firstName: 'Renamed',
    });
    expect(pair(rename.body.data!)).toEqual([32, 4]);
    const before = await stored(patient.id);
    for (const body of [
      { gestationalWeeksAtBirth: 30 },
      { gestationalDaysAtBirth: 2 },
      { gestationalWeeksAtBirth: null, gestationalDaysAtBirth: null },
      { gestationalWeeksAtBirth: 30, gestationalDaysAtBirth: null },
      { gestationalWeeksAtBirth: 45, gestationalDaysAtBirth: 0 },
      { gestationalWeeksAtBirth: 30, gestationalDaysAtBirth: 7 },
    ]) {
      const refused = await call('PATCH', `/patients/${patient.id}`, body);
      expect(refused.status).toBe(400);
      expect(await stored(patient.id)).toBe(before);
    }
    const changed = await call('PATCH', `/patients/${patient.id}`, {
      gestationalWeeksAtBirth: 22,
      gestationalDaysAtBirth: 0,
    });
    expect(changed.status).toBe(200);
    expect(pair(changed.body.data!)).toEqual([22, 0]);
  });

  it('records it for a patient that had none', async () => {
    const patient = await create();
    const edited = await call('PATCH', `/patients/${patient.id}`, {
      gestationalWeeksAtBirth: 29,
      gestationalDaysAtBirth: 0,
    });
    expect(pair(edited.body.data!)).toEqual([29, 0]);
  });

  it('answers 409 PATIENT_PASSIVE for a passive patient and leaves the row as it was', async () => {
    const patient = await create({
      gestationalWeeksAtBirth: 33,
      gestationalDaysAtBirth: 1,
    });
    await call('POST', `/patients/${patient.id}/passivate`);
    const before = await stored(patient.id);
    for (const body of [
      { gestationalWeeksAtBirth: 30, gestationalDaysAtBirth: 0 },
      { gestationalWeeksAtBirth: 30 },
    ]) {
      const refused = await call('PATCH', `/patients/${patient.id}`, body);
      expect([refused.status, refused.body.error?.code]).toEqual([
        409,
        'PATIENT_PASSIVE',
      ]);
    }
    expect(await stored(patient.id)).toBe(before);
  });

  it('rolls the whole edit back when its RUT is taken', async () => {
    const holder = await create();
    const patient = await create();
    const before = await stored(patient.id);
    const refused = await call('PATCH', `/patients/${patient.id}`, {
      rut: holder.rut,
      gestationalWeeksAtBirth: 28,
      gestationalDaysAtBirth: 1,
    });
    expect([refused.status, refused.body.error?.code]).toEqual([
      409,
      'PATIENT_RUT_TAKEN',
    ]);
    expect(await stored(patient.id)).toBe(before);
  });

  it('changes nothing the RNI payload carries (S6): same keys with or without a gestational age', async () => {
    const withGestation = await create({
      gestationalWeeksAtBirth: 30,
      gestationalDaysAtBirth: 2,
    });
    const without = await create();
    const keys = async (id: string) => {
      const registered = await call('POST', `/patients/${id}/immunizations`, {
        vaccineCode: 'BCG',
        dateAdministered: '2026-11-01',
      });
      expect(registered.status).toBe(201);
      return Object.keys(registered.body.data!.payloadRNI!.patient).sort();
    };
    const expected = ['dateOfBirth', 'firstName', 'id', 'lastName', 'run'];
    expect(await keys(withGestation.id)).toEqual(expected);
    expect(await keys(without.id)).toEqual(expected);
  });
});
