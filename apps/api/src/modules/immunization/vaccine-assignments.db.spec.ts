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

// Assigned vaccines over HTTP against a real PostgreSQL
// (docs/vaccination-schedule.md, "Assigned vaccines"): opt-in like the other
// live specs, against a private loopback database that already ran
// `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

const ORIGIN = 'https://localhost:3001';
const BORN = '2020-03-10';

/** The day `days` after another, both written YYYY-MM-DD. */
const shift = (day: string, days: number) =>
  addDays(new Date(`${day}T00:00:00.000Z`), days);

suite('assigned vaccines over HTTP against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const userId = randomUUID();
  const today = chileDay(new Date());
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
          rut: `va-${run}-${seq++}`,
          firstName: 'Assigned',
          lastName: `Vaccine-${run}`,
          dateOfBirth: new Date(`${BORN}T00:00:00.000Z`),
          isSimulated: true,
          ...extra,
        },
      })
    ).id;
  const assign = (id: string, body: unknown) =>
    call('POST', `/patients/${id}/vaccine-assignments`, body);
  const assigned = async (id: string) =>
    (await call('GET', `/patients/${id}/vaccine-assignments`)).body.data;
  const registered = async (id: string) =>
    (await call('GET', `/patients/${id}/immunizations`)).body.data;
  const register = (id: string, body: unknown) =>
    call('POST', `/patients/${id}/immunizations`, body);
  const passivate = (id: string) =>
    prisma.patient.update({
      where: { id },
      data: { status: 'PASSIVE', statusChangedAt: new Date() },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$executeRaw`INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES (${userId}::uuid, ${`va.${run}`}, 'x', 'STUDENT'::"UserRole", now())`;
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

  it('keeps an assigned vaccine pending, with its name and planned day, without registering anything', async () => {
    const id = await patient();

    const first = await assign(id, { vaccineCode: 'HPV' });
    const second = await assign(id, {
      vaccineCode: 'INFLUENZA',
      plannedOn: shift(today, 30),
    });

    expect([first.status, second.status]).toEqual([201, 201]);
    expect(await assigned(id)).toEqual([
      {
        id: second.body.data.id,
        patientId: id,
        vaccineCode: 'INFLUENZA',
        vaccineName: 'Influenza',
        plannedOn: shift(today, 30),
      },
      {
        id: first.body.data.id,
        patientId: id,
        vaccineCode: 'HPV',
        vaccineName: 'Virus papiloma humano (VPH)',
        plannedOn: null,
      },
    ]);
    expect(await registered(id)).toEqual([]);
  });

  it('registers an assigned vaccine once: the dose is stored and it is no longer pending', async () => {
    const id = await patient();
    const assignmentId = (await assign(id, { vaccineCode: 'HPV' })).body.data.id;
    const dose = {
      vaccineCode: 'HPV',
      dateAdministered: today,
      assignmentId,
    };

    const done = await register(id, dose);
    const again = await register(id, dose);

    expect(done.status).toBe(201);
    expect(again.status).toBe(404);
    expect(await assigned(id)).toEqual([]);
    expect(await registered(id)).toEqual([
      expect.objectContaining({
        vaccineCode: 'HPV',
        vaccineName: 'Virus papiloma humano (VPH)',
        dateAdministered: today,
      }),
    ]);
  });

  it('writes nothing when the assignment is of another patient or another vaccine', async () => {
    const id = await patient();
    const other = await patient();
    const assignmentId = (await assign(id, { vaccineCode: 'HPV' })).body.data.id;

    const foreign = await register(other, {
      vaccineCode: 'HPV',
      dateAdministered: today,
      assignmentId,
    });
    const mismatched = await register(id, {
      vaccineCode: 'BCG',
      dateAdministered: today,
      assignmentId,
    });

    expect([foreign.status, mismatched.status]).toEqual([404, 404]);
    expect(await registered(id)).toEqual([]);
    expect(await registered(other)).toEqual([]);
    expect(await assigned(id)).toHaveLength(1);
  });

  it('removes an assigned vaccine, only from its own patient', async () => {
    const id = await patient();
    const other = await patient();
    const assignmentId = (await assign(id, { vaccineCode: 'DTPA' })).body.data
      .id;
    const path = (owner: string) =>
      `/patients/${owner}/vaccine-assignments/${assignmentId}`;

    expect((await call('DELETE', path(other))).status).toBe(404);
    expect((await call('DELETE', path(id))).status).toBe(204);
    expect((await call('DELETE', path(id))).status).toBe(404);
    expect(await assigned(id)).toEqual([]);
  });

  it('refuses a day in the future or before the birth for a registration, and a planned day before it', async () => {
    const id = await patient();

    const future = await register(id, {
      vaccineCode: 'BCG',
      dateAdministered: shift(today, 1),
    });
    const early = await register(id, {
      vaccineCode: 'BCG',
      dateAdministered: shift(BORN, -1),
    });
    const planned = await assign(id, {
      vaccineCode: 'BCG',
      plannedOn: shift(BORN, -1),
    });
    const atBirth = await register(id, {
      vaccineCode: 'BCG',
      dateAdministered: BORN,
    });

    expect([future.status, early.status, planned.status]).toEqual([
      400, 400, 400,
    ]);
    expect(atBirth.status).toBe(201);
    expect(await registered(id)).toHaveLength(1);
    expect(await assigned(id)).toEqual([]);
  });

  it('freezes the assigned vaccines of a passive patient', async () => {
    const id = await patient();
    const assignmentId = (await assign(id, { vaccineCode: 'HPV' })).body.data.id;
    await passivate(id);

    const added = await assign(id, { vaccineCode: 'BCG' });
    const removed = await call(
      'DELETE',
      `/patients/${id}/vaccine-assignments/${assignmentId}`,
    );
    const recorded = await register(id, {
      vaccineCode: 'HPV',
      dateAdministered: today,
      assignmentId,
    });

    expect([added.status, removed.status, recorded.status]).toEqual([
      409, 409, 409,
    ]);
    expect(await assigned(id)).toHaveLength(1);
  });

  it('answers 404 for a real patient', async () => {
    const id = await patient({ isSimulated: false });

    expect((await assign(id, { vaccineCode: 'BCG' })).status).toBe(404);
    expect(
      (await call('GET', `/patients/${id}/vaccine-assignments`)).status,
    ).toBe(404);
  });

  it('serves the catalogue', async () => {
    const answer = await call('GET', '/vaccines');

    expect(answer.status).toBe(200);
    expect(answer.body.data).toContainEqual(
      expect.objectContaining({
        code: 'PPSV23',
        name: 'Neumocócica polisacárida 23 valente',
      }),
    );
  });
});
