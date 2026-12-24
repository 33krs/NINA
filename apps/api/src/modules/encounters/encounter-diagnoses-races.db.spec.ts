import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { PrismaService } from '../../prisma/prisma.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like encounter-diagnoses-http.db.spec.ts: a private loopback database
// that already ran `prisma migrate deploy`. Races on the diagnoses of an
// encounter (docs/encounter-diagnosis.md, S4, S5): none of them may leave a
// mixed list, an orphan, a 5xx, or a write after the patient became passive.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';

interface Diagnosis {
  code: string;
  name: string;
  isPrincipal: boolean;
}
interface Body {
  data?: Record<string, unknown> & { id?: string; diagnoses?: Diagnosis[] };
  error?: { code: string };
}

const principal = (code: string) => ({ code, isPrincipal: true });
const secondary = (code: string) => ({ code, isPrincipal: false });

suite('encounter diagnoses under concurrency against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const userId = randomUUID();
  const professionalId = professionalIdOf(`ed-http-${run}`);
  let app: INestApplication;
  let prisma: PrismaService;
  let base: string;
  let patientId: string;
  let minute = 0;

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
  const patient = async (isSimulated = true) =>
    (
      await prisma.patient.create({
        data: {
          rut: `ed-${run}-${minute++}`,
          firstName: 'Diagnosis',
          lastName: `Http-${run}`,
          dateOfBirth: new Date('1990-01-01'),
          isSimulated,
        },
      })
    ).id;
  const appointment = async (forPatient = patientId) => {
    const startTime = new Date(Date.UTC(2036, 5, 1, 8, minute++ * 30));
    return (
      await prisma.appointment.create({
        data: {
          patientId: forPatient,
          professionalId,
          startTime,
          endTime: new Date(startTime.getTime() + 30 * 60 * 1000),
          status: 'CONFIRMED',
        },
      })
    ).id;
  };
  /** An encounter created through the API, with these diagnoses if any. */
  const encounter = async (diagnoses?: unknown, forPatient = patientId) => {
    const result = await call('POST', '/encounters', {
      appointmentId: await appointment(forPatient),
      status: 'IN_PROGRESS',
      soapSubjective: 'subjective',
      ...(diagnoses === undefined ? {} : { diagnoses }),
    });
    expect(result.status).toBe(201);
    return result.body.data as NonNullable<Body['data']> & { id: string };
  };
  const edit = (id: string, body: unknown) =>
    call('PATCH', `/encounters/${id}`, body);
  const rows = async (id: string) =>
    (
      await prisma.encounterDiagnosis.findMany({
        where: { encounterId: id },
        orderBy: { code: 'asc' },
      })
    ).map((row) => [row.code, row.isPrincipal]);

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `ed-http-${run}`);
    await prisma.$executeRaw`INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES (${userId}::uuid, ${`ed.http.${run}`}, 'x', 'STUDENT'::"UserRole", now())`;
    patientId = await patient();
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

  const principalCodes = ['A09', 'E11.9', 'F32.0', 'I10', 'J06.9', 'K30'];

  it('records one encounter and one list when several creates race for the same appointment', async () => {
    const anomalies: unknown[] = [];
    for (let round = 0; round < 15; round++) {
      const appointmentId = await appointment();
      const lists = principalCodes.map((code, index) => [
        principal(code),
        secondary(principalCodes[(index + 1) % principalCodes.length]),
      ]);
      const results = await Promise.all(
        lists.map((diagnoses) =>
          call('POST', '/encounters', {
            appointmentId,
            status: 'IN_PROGRESS',
            diagnoses,
          }),
        ),
      );
      const winners = results.flatMap((result, index) =>
        result.status === 201 ? [index] : [],
      );
      const stored = await prisma.encounter.findMany({
        where: { appointmentId },
        select: { id: true },
      });
      const list =
        stored.length === 1
          ? await rows(stored[0].id)
          : [['no single encounter']];
      const expected =
        winners.length === 1
          ? lists[winners[0]]
              .map(({ code, isPrincipal }) => [code, isPrincipal])
              .sort()
          : [['no single winner']];
      if (
        winners.length !== 1 ||
        stored.length !== 1 ||
        JSON.stringify(list) !== JSON.stringify(expected) ||
        results.filter((result) => result.status === 409).length !==
          results.length - 1
      )
        anomalies.push({
          statuses: results.map((result) => result.status),
          stored: stored.length,
          list,
        });
    }

    expect(anomalies).toEqual([]);
  });

  it('keeps the list of the edit that completed the encounter when a plain replacement races it', async () => {
    const anomalies: unknown[] = [];
    for (let round = 0; round < 20; round++) {
      const created = await encounter([principal('J00')]);
      const [completing, plain] = await Promise.all([
        edit(created.id, {
          status: 'COMPLETED',
          diagnoses: [principal('I10')],
        }),
        edit(created.id, { diagnoses: [principal('K30')] }),
      ]);
      const stored = await rows(created.id);
      if (
        completing.status !== 200 ||
        ![200, 409].includes(plain.status) ||
        JSON.stringify(stored) !== JSON.stringify([['I10', true]])
      )
        anomalies.push({
          completing: completing.status,
          plain: plain.status,
          stored,
        });
    }

    expect(anomalies).toEqual([]);
  });

  /** Holds a passivation of the patient open (row updated, not committed) while `during` runs. */
  const withPassivationInFlight = async <T>(
    patientToPassivate: string,
    during: () => Promise<T>,
  ) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const open = new Promise<void>((resolve) => {
      started = resolve;
    });
    const passivation = prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`UPDATE "Patient" SET "status" = 'PASSIVE'::"PatientStatus", "statusChangedAt" = now() WHERE "id" = ${patientToPassivate}`;
        started();
        await held;
      },
      { timeout: 20_000 },
    );
    await open;
    let settled = false;
    const pending = during().then((result) => {
      settled = true;
      return result;
    });
    await delay(600);
    const waited = !settled;
    release();
    await passivation;
    return { waited, result: await pending };
  };

  it('waits for a passivation in flight, and then refuses the replacement and keeps the list', async () => {
    const racing = await patient();
    const created = await encounter([principal('J00')], racing);

    const { waited, result } = await withPassivationInFlight(racing, () =>
      edit(created.id, { diagnoses: [principal('I10')] }),
    );

    expect(waited).toBe(true);
    expect(result.status).toBe(409);
    expect(result.body.error?.code).toBe('PATIENT_PASSIVE');
    expect(await rows(created.id)).toEqual([['J00', true]]);
  });

  it('waits for a passivation in flight, and then refuses the create with its diagnoses', async () => {
    const racing = await patient();
    const appointmentId = await appointment(racing);

    const { waited, result } = await withPassivationInFlight(racing, () =>
      call('POST', '/encounters', {
        appointmentId,
        status: 'IN_PROGRESS',
        diagnoses: [principal('I10')],
      }),
    );

    expect(waited).toBe(true);
    expect(result.status).toBe(409);
    expect(result.body.error?.code).toBe('PATIENT_PASSIVE');
    expect(await prisma.encounter.count({ where: { appointmentId } })).toBe(0);
  });

  /** Holds the row of an encounter and a clear of its list open (not committed) while `during` runs. */
  const withClearInFlight = async <T>(
    encounterId: string,
    during: () => Promise<T>,
  ) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const open = new Promise<void>((resolve) => {
      started = resolve;
    });
    const clearing = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Encounter" WHERE "id" = ${encounterId} FOR NO KEY UPDATE`;
        await tx.$executeRaw`DELETE FROM "EncounterDiagnosis" WHERE "encounterId" = ${encounterId}`;
        started();
        await held;
      },
      { timeout: 20_000 },
    );
    await open;
    let settled = false;
    const pending = during().then((result) => {
      settled = true;
      return result;
    });
    await delay(600);
    const waited = !settled;
    release();
    await clearing;
    return { waited, result: await pending };
  };

  it('waits for a clear of the list in flight and then refuses to complete: the encounter stays open', async () => {
    const created = await encounter([principal('I10')]);

    const { waited, result } = await withClearInFlight(created.id, () =>
      edit(created.id, { status: 'COMPLETED' }),
    );

    expect(waited).toBe(true);
    expect(result.status).toBe(400);
    expect(result.body.error).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await rows(created.id)).toEqual([]);
    const row = await prisma.encounter.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(row.status).toBe('IN_PROGRESS');
  });

  it('never leaves a completed encounter with no diagnosis when a completion races a clear of the list', async () => {
    const anomalies: unknown[] = [];
    for (let round = 0; round < 25; round++) {
      const created = await encounter([principal('I10')]);
      const [completing, clearing] = await Promise.all([
        edit(created.id, { status: 'COMPLETED' }),
        edit(created.id, { diagnoses: [] }),
      ]);
      const row = await prisma.encounter.findUniqueOrThrow({
        where: { id: created.id },
      });
      const kept = await rows(created.id);
      // Either the completion won (200) and the clear finds it completed (409),
      // or the clear won (200) and the completion is refused (400).
      const ok =
        (completing.status === 200 &&
          clearing.status === 409 &&
          row.status === 'COMPLETED' &&
          kept.length === 1) ||
        (completing.status === 400 &&
          clearing.status === 200 &&
          row.status === 'IN_PROGRESS' &&
          kept.length === 0);
      if (!ok)
        anomalies.push({
          completing: completing.status,
          clearing: clearing.status,
          status: row.status,
          kept,
        });
    }

    expect(anomalies).toEqual([]);
  });

  it('completes with the list a racing replacement wrote, never with a mixed one', async () => {
    const anomalies: unknown[] = [];
    for (let round = 0; round < 20; round++) {
      const created = await encounter([principal('J00')]);
      const [completing, replacing] = await Promise.all([
        edit(created.id, { status: 'COMPLETED' }),
        edit(created.id, { diagnoses: [principal('K30')] }),
      ]);
      const kept = await rows(created.id);
      const row = await prisma.encounter.findUniqueOrThrow({
        where: { id: created.id },
      });
      const ok =
        row.status === 'COMPLETED' &&
        completing.status === 200 &&
        ((replacing.status === 200 &&
          kept.length === 1 &&
          kept[0][0] === 'K30') ||
          (replacing.status === 409 &&
            kept.length === 1 &&
            kept[0][0] === 'J00'));
      if (!ok)
        anomalies.push({
          completing: completing.status,
          replacing: replacing.status,
          kept,
        });
    }

    expect(anomalies).toEqual([]);
  });
});
