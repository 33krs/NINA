import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../app.module';
import { PrismaService } from '../prisma/prisma.service';
import { BrowserRequestPolicy } from '../modules/auth/browser-request-policy';

// Opt-in like encounter-diagnoses-http.db.spec.ts: a private loopback database
// that already ran `prisma migrate deploy`. The whole application answers over
// HTTP on the real schema (docs/patient-background.md).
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
  data?: Record<string, unknown> & { id: string };
  error?: { code: string; details?: { field: string }[] };
}

suite('patient background over HTTP against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const userId = randomUUID();
  let app: INestApplication;
  let prisma: PrismaService;
  let base: string;
  let counter = 0;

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
  const person = () => ({
    rut: `bg-${run}-${counter++}`,
    firstName: 'Back',
    lastName: `Ground-${run}`,
    dateOfBirth: '1990-01-01',
    sex: 'FEMALE',
    healthInsurance: 'NONE',
  });
  const patient = async (extra: Record<string, unknown> = {}) => {
    const result = await call('POST', '/patients', { ...person(), ...extra });
    expect(result.status).toBe(201);
    return result.body.data!.id;
  };
  const read = async (id: string) =>
    (await call('GET', `/patients/${id}/background`)).body.data;
  const save = (id: string, body: unknown) =>
    call('PUT', `/patients/${id}/background`, body);
  const NOTHING = {
    surgeries: null,
    allergies: null,
    regularMedications: null,
    habits: null,
    other: null,
    familyHistory: [],
    version: 0,
    updatedAt: null,
    updatedBy: null,
  };

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$executeRaw`INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES (${userId}::uuid, ${`bg.http.${run}`}, 'x', 'STUDENT'::"UserRole", now())`;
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
      .useValue({
        isOpen: false,
        isReady: true,
        connect: async () => undefined,
        withCommandOptions: () => ({ set: async () => 'OK' }),
        eval: async () => 1,
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
  });

  it('creates a patient with its background and problems in one request', async () => {
    const id = await patient({
      background: {
        allergies: ' Penicilina ',
        habits: ' ',
        familyHistory: [
          { condition: 'Diabetes', relationship: 'MOTHER' },
          { condition: 'Asma', relationship: 'SIBLING' },
        ],
      },
      problems: [{ code: 'I10', startedOn: '2020-03-01' }, { code: 'E11.9' }],
    });

    expect(await read(id)).toEqual({
      ...NOTHING,
      allergies: 'Penicilina',
      familyHistory: [
        { condition: 'Diabetes', relationship: 'MOTHER' },
        { condition: 'Asma', relationship: 'SIBLING' },
      ],
      version: 1,
      updatedAt: expect.any(String),
      updatedBy: { id: userId, username: `bg.http.${run}` },
    });
    const problems = await prisma.healthProblem.findMany({
      where: { patientId: id },
      orderBy: { startedOn: 'asc' },
    });
    expect(problems).toMatchObject([
      { code: 'I10', status: 'ACTIVE', recordedById: userId },
      { code: 'E11.9', status: 'ACTIVE', recordedById: userId },
    ]);
    expect(problems[0].startedOn.toISOString()).toBe(
      '2020-03-01T00:00:00.000Z',
    );
  });

  it('takes a problem written by hand with the new patient', async () => {
    const id = await patient({ problems: [{ text: ' Dolor  de mochila ' }] });

    expect(
      await prisma.healthProblem.findMany({
        where: { patientId: id },
        select: { code: true, text: true, status: true },
      }),
    ).toEqual([{ code: null, text: 'Dolor de mochila', status: 'ACTIVE' }]);
  });

  it('stores nothing for an empty background', async () => {
    const id = await patient({ background: { habits: '' }, problems: [] });

    expect(await read(id)).toEqual(NOTHING);
    expect(
      await prisma.patientBackground.count({ where: { patientId: id } }),
    ).toBe(0);
  });

  it('creates no patient when a part of its record is wrong', async () => {
    const wrong = [
      [{ problems: [{ code: 'NOPE' }] }, 'problems.0.code'],
      [
        { problems: [{ code: 'I10', startedOn: '1989-12-31' }] },
        'problems.0.startedOn',
      ],
      [{ problems: [{ code: 'I10' }, { code: 'I10' }] }, 'problems.1.code'],
      [
        {
          background: {
            familyHistory: [{ condition: ' ', relationship: 'MOTHER' }],
          },
        },
        'background.familyHistory.0.condition',
      ],
      [
        {
          background: {
            familyHistory: [{ condition: 'Asma', relationship: 'NEIGHBOUR' }],
          },
        },
        'background.familyHistory.0.relationship',
      ],
      [{ background: null }, 'background'],
    ] as const;
    for (const [extra, field] of wrong) {
      const input = { ...person(), ...extra };
      const result = await call('POST', '/patients', input);

      expect(result.status).toBe(400);
      expect(result.body.error?.details?.map((detail) => detail.field)).toEqual(
        expect.arrayContaining([field]),
      );
      expect(await prisma.patient.count({ where: { rut: input.rut } })).toBe(0);
    }
  });

  it('replaces the whole background and refuses a save over a newer one', async () => {
    const id = await patient();

    const first = await save(id, {
      version: 0,
      surgeries: 'Apendicectomía',
      familyHistory: [{ condition: 'Asma', relationship: 'FATHER' }],
    });
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ version: 1 });
    const second = await save(id, { version: 1, allergies: 'Látex' });
    expect(second.body.data).toMatchObject({
      version: 2,
      surgeries: null,
      allergies: 'Látex',
      familyHistory: [],
    });

    const late = await save(id, { version: 1, habits: 'Fuma' });
    expect(late.status).toBe(409);
    expect(late.body.error?.code).toBe('BACKGROUND_VERSION_CONFLICT');
    expect(await read(id)).toMatchObject({
      version: 2,
      allergies: 'Látex',
      habits: null,
    });
  });

  it('lets only one of many first saves at once through', async () => {
    const id = await patient();

    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        save(id, { version: 0, other: `Nota ${index}` }),
      ),
    );

    expect(results.map(({ status }) => status).sort()).toEqual([
      200, 409, 409, 409, 409, 409,
    ]);
    expect(await read(id)).toMatchObject({ version: 1 });
  });

  it('reads the background of a passive patient and refuses to change it', async () => {
    const id = await patient({ background: { allergies: 'Látex' } });
    await call('POST', `/patients/${id}/passivate`);

    expect(await read(id)).toMatchObject({ allergies: 'Látex' });
    const refused = await save(id, { version: 1 });
    expect(refused.status).toBe(409);
    expect(refused.body.error?.code).toBe('PATIENT_PASSIVE');
  });

  it('answers a real or missing patient as absent, and the database refuses the first', async () => {
    const real = await prisma.patient.create({
      data: {
        rut: `bg-${run}-real`,
        firstName: 'Real',
        lastName: `Ground-${run}`,
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: false,
      },
    });
    for (const id of [real.id, randomUUID()]) {
      expect((await call('GET', `/patients/${id}/background`)).status).toBe(
        404,
      );
      expect((await save(id, { version: 0 })).status).toBe(404);
    }
    await expect(
      prisma.patientBackground.create({
        data: { patientId: real.id, updatedById: userId },
      }),
    ).rejects.toThrow(/foreign key|constraint/i);
  });

  it('stores a mother written by hand, and drops her when a RUT is assigned', async () => {
    const newborn = { ...person(), rut: undefined };
    const result = await call('POST', '/patients', {
      ...newborn,
      identificationType: 'NEWBORN_NO_RUN',
      motherName: ' Rosa Quispe ',
      motherRut: '22.222.222-2',
    });
    expect(result.status).toBe(201);
    expect(result.body.data).toMatchObject({
      motherId: null,
      motherName: 'Rosa Quispe',
      motherRut: '22.222.222-2',
    });

    const assigned = await call('PATCH', `/patients/${result.body.data!.id}`, {
      rut: `bg-${run}-grown`,
    });
    expect(assigned.body.data).toMatchObject({
      identificationType: 'RUN',
      motherName: null,
      motherRut: null,
    });
  });

  it('the database refuses half a mother, and two of them', async () => {
    const mother = await patient();
    const data = {
      identificationType: 'NEWBORN_NO_RUN' as const,
      firstName: 'Raw',
      lastName: `Ground-${run}`,
      dateOfBirth: new Date('2026-12-01'),
      isSimulated: true,
    };
    for (const wrong of [
      { motherName: 'Rosa' },
      { motherRut: '1-9', motherId: mother },
      { motherName: ' ', motherRut: '1-9' },
      { motherId: mother, motherName: 'Rosa', motherRut: '1-9' },
    ])
      await expect(
        prisma.patient.create({ data: { ...data, ...wrong } }),
      ).rejects.toThrow(/check|constraint/i);
  });
});
