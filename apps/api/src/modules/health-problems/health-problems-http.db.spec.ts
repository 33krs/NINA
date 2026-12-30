import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { chileDay } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';

// Opt-in like encounter-diagnoses-http.db.spec.ts: a private loopback database
// that already ran `prisma migrate deploy`. The whole application answers over
// HTTP on the real schema (docs/health-problems.md, S3 to S6).
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

const { fetch } = globalThis;
const ORIGIN = 'https://localhost:3001';

interface Problem {
  id: string;
  code: string;
  name: string;
  status: 'ACTIVE' | 'RESOLVED';
  startedOn: string;
  resolvedOn: string | null;
}
interface Body {
  data?: Problem & Problem[];
  meta?: { total: number; page: number; pageSize: number };
  error?: { code: string; details?: { field: string }[] };
}

suite('health problems over HTTP against a real database', () => {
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
  const patient = async (
    options: { isSimulated?: boolean; born?: string } = {},
  ) =>
    (
      await prisma.patient.create({
        data: {
          rut: `hp-${run}-${counter++}`,
          firstName: 'Health',
          lastName: `Problem-${run}`,
          dateOfBirth: new Date(options.born ?? '1990-01-01'),
          isSimulated: options.isSimulated ?? true,
        },
      })
    ).id;
  const add = (id: string, body: unknown) =>
    call('POST', `/patients/${id}/problems`, body);
  const resolve = (id: string, problemId: string, body: unknown = {}) =>
    call('POST', `/patients/${id}/problems/${problemId}/resolve`, body);
  const list = (id: string, query = '') =>
    call('GET', `/patients/${id}/problems${query}`);
  /** The whole stored row, so "left as it was" includes every column. */
  const stored = async (id: string) =>
    (
      await prisma.$queryRaw<{ row: string }[]>`
        SELECT t::text AS row FROM "HealthProblem" t WHERE id = ${id}`
    )[0].row;
  const rows = async (id: string) =>
    (
      await prisma.healthProblem.findMany({
        where: { patientId: id },
        orderBy: [{ code: 'asc' }, { startedOn: 'asc' }],
      })
    ).map((row) => [row.code, row.status]);
  const passivate = (id: string) =>
    prisma.$executeRaw`UPDATE "Patient" SET "status" = 'PASSIVE'::"PatientStatus", "statusChangedAt" = now() WHERE "id" = ${id}`;
  /** Holds a passivation of the patient open (row updated, not committed) while `during` runs. */
  const withPassivationInFlight = async <T>(
    patientToPassivate: string,
    during: () => Promise<T>,
  ) => {
    let release!: () => void;
    const held = new Promise<void>((done) => {
      release = done;
    });
    let started!: () => void;
    const open = new Promise<void>((done) => {
      started = done;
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

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$executeRaw`INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES (${userId}::uuid, ${`hp.http.${run}`}, 'x', 'STUDENT'::"UserRole", now())`;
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

  it('stores a problem with its author and answers it with the name of the code', async () => {
    const id = await patient();

    const result = await add(id, { code: 'E11.9', startedOn: '2026-03-01' });

    expect(result.status).toBe(201);
    expect(result.body.data).toEqual({
      id: expect.any(String),
      code: 'E11.9',
      name: expect.stringMatching(/diabetes/i),
      status: 'ACTIVE',
      startedOn: '2026-03-01',
      resolvedOn: null,
    });
    const row = await prisma.healthProblem.findUniqueOrThrow({
      where: { id: result.body.data!.id },
    });
    expect(row).toMatchObject({
      patientId: id,
      code: 'E11.9',
      status: 'ACTIVE',
      recordedById: userId,
      resolvedOn: null,
      resolvedById: null,
    });
    expect(row.startedOn.toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });

  it('keeps one written by hand, once while active, with no guarantee nor risk', async () => {
    const id = await patient();

    const added = await add(id, { text: ' Hipertensión  mal controlada ' });

    expect(added.status).toBe(201);
    expect(added.body.data).toMatchObject({
      code: null,
      name: 'Hipertensión mal controlada',
      status: 'ACTIVE',
    });
    expect(
      (await add(id, { text: 'HIPERTENSIÓN mal controlada' })).status,
    ).toBe(409);
    expect((await add(id, { code: 'I10', text: 'x' })).status).toBe(400);
    expect((await add(id, {})).status).toBe(400);
    expect((await call('GET', `/patients/${id}/risk`)).body.data).toEqual({
      level: 'G0',
      conditions: [],
    });
    expect((await call('GET', `/patients/${id}/ges`)).body.data).toEqual({
      guarantees: [],
    });
  });

  it('starts the problem today on a Chile clock when no day is sent', async () => {
    const id = await patient();
    const before = chileDay(new Date());

    const result = await add(id, { code: 'I10' });

    expect(result.status).toBe(201);
    expect([before, chileDay(new Date())]).toContain(
      result.body.data!.startedOn,
    );
  });

  it('accepts the day of birth and refuses the day before it, storing nothing', async () => {
    const id = await patient({ born: '2000-06-15' });

    const refused = await add(id, { code: 'I10', startedOn: '2000-06-14' });
    expect(refused.status).toBe(400);
    expect(refused.body.error?.details?.map(({ field }) => field)).toEqual([
      'startedOn',
    ]);
    expect(await rows(id)).toEqual([]);

    expect(
      (await add(id, { code: 'I10', startedOn: '2000-06-15' })).status,
    ).toBe(201);
  });

  it('refuses a second active problem of the same code and keeps the first', async () => {
    const id = await patient();
    const first = await add(id, { code: 'I10', startedOn: '2026-03-01' });
    const before = await stored(first.body.data!.id);

    const second = await add(id, { code: 'I10', startedOn: '2026-04-01' });

    expect(second.status).toBe(409);
    expect(second.body.error?.code).toBe('PROBLEM_ALREADY_ACTIVE');
    expect(await rows(id)).toEqual([['I10', 'ACTIVE']]);
    expect(await stored(first.body.data!.id)).toBe(before);
  });

  it('resolves a problem and keeps it as history, then accepts the same code again', async () => {
    const id = await patient();
    const first = await add(id, { code: 'F32.0', startedOn: '2026-01-10' });

    const resolved = await resolve(id, first.body.data!.id, {
      resolvedOn: '2026-02-20',
    });
    expect(resolved.status).toBe(200);
    expect(resolved.body.data).toMatchObject({
      status: 'RESOLVED',
      startedOn: '2026-01-10',
      resolvedOn: '2026-02-20',
    });
    const row = await prisma.healthProblem.findUniqueOrThrow({
      where: { id: first.body.data!.id },
    });
    expect(row.resolvedById).toBe(userId);

    const again = await add(id, { code: 'F32.0', startedOn: '2026-05-01' });
    expect(again.status).toBe(201);
    expect(await rows(id)).toEqual([
      ['F32.0', 'RESOLVED'],
      ['F32.0', 'ACTIVE'],
    ]);
  });

  it('refuses to resolve a problem twice and leaves the first resolution as it was', async () => {
    const id = await patient();
    const problem = await add(id, { code: 'I25.9', startedOn: '2026-01-10' });
    await resolve(id, problem.body.data!.id, { resolvedOn: '2026-02-20' });
    const before = await stored(problem.body.data!.id);

    const second = await resolve(id, problem.body.data!.id, {
      resolvedOn: '2026-03-30',
    });

    expect(second.status).toBe(409);
    expect(second.body.error?.code).toBe('PROBLEM_ALREADY_RESOLVED');
    expect(await stored(problem.body.data!.id)).toBe(before);
  });

  it('accepts the day the problem started and refuses an earlier one', async () => {
    const id = await patient();
    const problem = await add(id, { code: 'E03.9', startedOn: '2026-03-01' });
    const before = await stored(problem.body.data!.id);

    const early = await resolve(id, problem.body.data!.id, {
      resolvedOn: '2026-02-28',
    });
    expect(early.status).toBe(400);
    expect(early.body.error?.details?.map(({ field }) => field)).toEqual([
      'resolvedOn',
    ]);
    expect(await stored(problem.body.data!.id)).toBe(before);

    const same = await resolve(id, problem.body.data!.id, {
      resolvedOn: '2026-03-01',
    });
    expect(same.status).toBe(200);
  });

  it('answers 404 PROBLEM_NOT_FOUND for a problem of another patient and leaves it as it was', async () => {
    const owner = await patient();
    const other = await patient();
    const problem = await add(owner, { code: 'J45.9' });
    const before = await stored(problem.body.data!.id);

    const result = await resolve(other, problem.body.data!.id);

    expect(result.status).toBe(404);
    expect(result.body.error?.code).toBe('PROBLEM_NOT_FOUND');
    expect(await stored(problem.body.data!.id)).toBe(before);
    expect((await resolve(owner, randomUUID())).body.error?.code).toBe(
      'PROBLEM_NOT_FOUND',
    );
  });

  it('answers 404 PATIENT_NOT_FOUND for a real patient and a missing one, storing nothing', async () => {
    const real = await patient({ isSimulated: false });

    for (const id of [real, randomUUID()]) {
      expect((await add(id, { code: 'I10' })).body.error?.code).toBe(
        'PATIENT_NOT_FOUND',
      );
      expect((await list(id)).body.error?.code).toBe('PATIENT_NOT_FOUND');
      expect((await resolve(id, randomUUID())).body.error?.code).toBe(
        'PATIENT_NOT_FOUND',
      );
    }
    expect(await rows(real)).toEqual([]);
  });

  it('refuses both writes for a passive patient and still lists its problems', async () => {
    const id = await patient();
    const problem = await add(id, { code: 'K30', startedOn: '2026-03-01' });
    await passivate(id);
    const before = await stored(problem.body.data!.id);

    const added = await add(id, { code: 'I10' });
    const resolved = await resolve(id, problem.body.data!.id);

    expect([added.status, added.body.error?.code]).toEqual([
      409,
      'PATIENT_PASSIVE',
    ]);
    expect([resolved.status, resolved.body.error?.code]).toEqual([
      409,
      'PATIENT_PASSIVE',
    ]);
    expect(await stored(problem.body.data!.id)).toBe(before);
    expect(await rows(id)).toEqual([['K30', 'ACTIVE']]);
    const read = await list(id);
    expect(read.status).toBe(200);
    expect(read.body.data).toHaveLength(1);
  });

  describe('the list', () => {
    const seedProblem = (
      patientId: string,
      code: string,
      startedOn: string,
      resolvedOn?: string,
    ) =>
      prisma.healthProblem.create({
        data: {
          patientId,
          code,
          startedOn: new Date(`${startedOn}T00:00:00Z`),
          recordedById: userId,
          ...(resolvedOn
            ? {
                status: 'RESOLVED',
                resolvedOn: new Date(`${resolvedOn}T00:00:00Z`),
                resolvedById: userId,
              }
            : {}),
        },
      });

    it('lists the active problems first, the latest start first, then the resolved ones by resolution day', async () => {
      const id = await patient();
      const old = await seedProblem(id, 'I10', '2020-01-01');
      const recent = await seedProblem(id, 'E11.9', '2026-02-01');
      const early = await seedProblem(id, 'J06.9', '2026-01-01', '2026-01-10');
      const late = await seedProblem(id, 'J03.9', '2026-03-01', '2026-03-05');
      // Same resolution day: the later start first, then the id.
      const tieLate = await seedProblem(
        id,
        'J30.2',
        '2026-03-02',
        '2026-03-05',
      );
      const tieEarly = await seedProblem(
        id,
        'M54.5',
        '2026-03-01',
        '2026-03-05',
      );

      const result = await list(id);

      expect(result.status).toBe(200);
      expect(result.body.meta).toEqual({ total: 6, page: 1, pageSize: 50 });
      const ids = (result.body.data as unknown as Problem[]).map(
        ({ id }) => id,
      );
      expect(ids.slice(0, 2)).toEqual([recent.id, old.id]);
      expect(ids.slice(2, 3)).toEqual([tieLate.id]);
      expect(new Set(ids.slice(3, 5))).toEqual(new Set([late.id, tieEarly.id]));
      expect(ids[5]).toBe(early.id);
      expect(
        (result.body.data as unknown as Problem[]).map(({ status }) => status),
      ).toEqual([
        'ACTIVE',
        'ACTIVE',
        'RESOLVED',
        'RESOLVED',
        'RESOLVED',
        'RESOLVED',
      ]);
    });

    it('pages the resolved history 50 at a time with every active problem on the first page', async () => {
      const id = await patient();
      await seedProblem(id, 'I10', '2020-01-01');
      await seedProblem(id, 'E11.9', '2021-01-01');
      await prisma.healthProblem.createMany({
        data: Array.from({ length: 55 }, (_, index) => ({
          patientId: id,
          code: 'J06.9',
          startedOn: new Date('2024-01-01T00:00:00Z'),
          status: 'RESOLVED' as const,
          resolvedOn: new Date(Date.UTC(2024, 0, 2 + index)),
          recordedById: userId,
          resolvedById: userId,
        })),
      });

      const first = await list(id);
      const second = await list(id, '?page=2');

      expect(first.body.meta).toEqual({ total: 57, page: 1, pageSize: 50 });
      const firstPage = first.body.data as unknown as Problem[];
      expect(firstPage).toHaveLength(50);
      expect(firstPage.slice(0, 2).map(({ status }) => status)).toEqual([
        'ACTIVE',
        'ACTIVE',
      ]);
      expect(firstPage[2].resolvedOn).toBe('2024-02-25');
      const secondPage = second.body.data as unknown as Problem[];
      expect(secondPage).toHaveLength(7);
      expect(secondPage.at(-1)?.resolvedOn).toBe('2024-01-02');
    });
  });

  describe('races', () => {
    it('lets one of many concurrent adds of one code through and refuses the rest', async () => {
      const id = await patient();

      const results = await Promise.all(
        Array.from({ length: 8 }, () => add(id, { code: 'I10' })),
      );

      expect(results.filter(({ status }) => status === 201)).toHaveLength(1);
      expect(
        results
          .filter(({ status }) => status !== 201)
          .map(({ status, body }) => [status, body.error?.code]),
      ).toEqual(Array(7).fill([409, 'PROBLEM_ALREADY_ACTIVE']));
      expect(await rows(id)).toEqual([['I10', 'ACTIVE']]);
    });

    it('gives one 200 to many concurrent resolutions of one problem and 409 to the rest', async () => {
      const id = await patient();
      const problem = await add(id, { code: 'I10', startedOn: '2026-01-01' });

      const results = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          resolve(id, problem.body.data!.id, {
            resolvedOn: `2026-02-${String(index + 1).padStart(2, '0')}`,
          }),
        ),
      );

      expect(results.filter(({ status }) => status === 200)).toHaveLength(1);
      expect(
        results
          .filter(({ status }) => status !== 200)
          .map(({ status, body }) => [status, body.error?.code]),
      ).toEqual(Array(7).fill([409, 'PROBLEM_ALREADY_RESOLVED']));
      const winner = results.find(({ status }) => status === 200)!;
      const row = await prisma.healthProblem.findUniqueOrThrow({
        where: { id: problem.body.data!.id },
      });
      expect(row.resolvedOn?.toISOString().slice(0, 10)).toBe(
        winner.body.data!.resolvedOn,
      );
    });

    it('keeps one active problem per code when adds and resolutions race, with no server error', async () => {
      const id = await patient();
      const anomalies: string[] = [];

      for (let round = 0; round < 15; round++) {
        const current = await add(id, {
          code: 'E66.9',
          startedOn: '2026-01-01',
        });
        const activeId =
          current.status === 201
            ? current.body.data!.id
            : (
                await prisma.healthProblem.findFirstOrThrow({
                  where: { patientId: id, code: 'E66.9', status: 'ACTIVE' },
                })
              ).id;
        const results = await Promise.all([
          resolve(id, activeId),
          add(id, { code: 'E66.9' }),
          add(id, { code: 'E66.9' }),
          resolve(id, activeId),
        ]);
        for (const { status, body } of results)
          if (![200, 201, 409].includes(status))
            anomalies.push(`round ${round}: ${status} ${body.error?.code}`);
        const active = await prisma.healthProblem.count({
          where: { patientId: id, code: 'E66.9', status: 'ACTIVE' },
        });
        if (active > 1) anomalies.push(`round ${round}: ${active} active`);
        // Start the next round from nothing active.
        await prisma.healthProblem.updateMany({
          where: { patientId: id, status: 'ACTIVE' },
          data: {
            status: 'RESOLVED',
            // After any start day: the database refuses an earlier resolution.
            resolvedOn: new Date('2099-01-01T00:00:00Z'),
            resolvedById: userId,
          },
        });
      }

      expect(anomalies).toEqual([]);
    });

    it('waits for a passivation in flight, and then refuses the add and stores nothing', async () => {
      const racing = await patient();

      const { waited, result } = await withPassivationInFlight(racing, () =>
        add(racing, { code: 'I10' }),
      );

      expect(waited).toBe(true);
      expect(result.status).toBe(409);
      expect(result.body.error?.code).toBe('PATIENT_PASSIVE');
      expect(await rows(racing)).toEqual([]);
    });

    it('waits for a passivation in flight, and then refuses the resolution and keeps the problem active', async () => {
      const racing = await patient();
      const problem = await add(racing, { code: 'I10' });
      const before = await stored(problem.body.data!.id);

      const { waited, result } = await withPassivationInFlight(racing, () =>
        resolve(racing, problem.body.data!.id),
      );

      expect(waited).toBe(true);
      expect(result.status).toBe(409);
      expect(result.body.error?.code).toBe('PATIENT_PASSIVE');
      expect(await stored(problem.body.data!.id)).toBe(before);
    });

    /**
     * The other direction: a write that holds the patient lock while it waits on
     * something else keeps a passivation waiting, and the passivation then
     * lands after the write instead of overtaking it.
     */
    const passivationWaitsFor = async (
      patientToPassivate: string,
      blocker: () => Promise<{ release: () => void; done: Promise<unknown> }>,
      write: () => Promise<{ status: number }>,
    ) => {
      const { release, done } = await blocker();
      let writeSettled = false;
      const writing = write().then((result) => {
        writeSettled = true;
        return result;
      });
      await delay(300);
      let passivated = false;
      const passivating = passivate(patientToPassivate).then(() => {
        passivated = true;
      });
      await delay(700);
      const heldBack = !writeSettled && !passivated;
      release();
      await done;
      const result = await writing;
      await passivating;
      return { heldBack, result };
    };
    const statusOf = async (id: string) =>
      (await prisma.patient.findUniqueOrThrow({ where: { id } })).status;

    it('holds a passivation back while an add waits on the unique index, and the add lands first', async () => {
      const racing = await patient();
      const blocker = async () => {
        let release!: () => void;
        const held = new Promise<void>((done) => {
          release = done;
        });
        let started!: () => void;
        const open = new Promise<void>((done) => {
          started = done;
        });
        // An uncommitted ACTIVE row of the same code: the add blocks on it.
        const done = prisma
          .$transaction(
            async (tx) => {
              await tx.$executeRaw`INSERT INTO "HealthProblem" ("id", "patientId", "code", "status", "startedOn", "recordedById") VALUES (${randomUUID()}::uuid, ${racing}::uuid, 'I10', 'ACTIVE'::"HealthProblemStatus", '2020-01-01', ${userId}::uuid)`;
              started();
              await held;
              throw new Error('roll the blocker back');
            },
            { timeout: 20_000 },
          )
          .catch((error: Error) => {
            if (error.message !== 'roll the blocker back') throw error;
          });
        // A blocker that failed to set up fails the test now, not at its timeout.
        await Promise.race([open, done]);
        return { release, done };
      };

      const { heldBack, result } = await passivationWaitsFor(
        racing,
        blocker,
        () => add(racing, { code: 'I10', startedOn: '2026-01-01' }),
      );

      expect(heldBack).toBe(true);
      expect(result.status).toBe(201);
      expect(await rows(racing)).toEqual([['I10', 'ACTIVE']]);
      expect(await statusOf(racing)).toBe('PASSIVE');
    });

    it('holds a passivation back while a resolution waits on the problem row, and the resolution lands first', async () => {
      const racing = await patient();
      const problem = await add(racing, {
        code: 'I10',
        startedOn: '2026-01-01',
      });
      const problemId = problem.body.data!.id;
      const blocker = async () => {
        let release!: () => void;
        const held = new Promise<void>((done) => {
          release = done;
        });
        let started!: () => void;
        const open = new Promise<void>((done) => {
          started = done;
        });
        // The problem row locked by someone else: the resolution blocks on it.
        const done = prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`SELECT 1 FROM "HealthProblem" WHERE "id" = ${problemId} FOR UPDATE`;
            started();
            await held;
          },
          { timeout: 20_000 },
        );
        await Promise.race([open, done]);
        return { release, done };
      };

      const { heldBack, result } = await passivationWaitsFor(
        racing,
        blocker,
        () => resolve(racing, problemId, { resolvedOn: '2026-02-01' }),
      );

      expect(heldBack).toBe(true);
      expect(result.status).toBe(200);
      expect(await rows(racing)).toEqual([['I10', 'RESOLVED']]);
      expect(await statusOf(racing)).toBe('PASSIVE');
    });
  });

  describe('the risk', () => {
    interface RiskAnswer {
      level: string;
      conditions: { code: string; name: string }[];
    }
    const risk = async (id: string) => {
      const result = await call('GET', `/patients/${id}/risk`);
      return {
        status: result.status,
        data: result.body.data as unknown as RiskAnswer,
        error: result.body.error,
      };
    };
    const codesOf = (answer: RiskAnswer) =>
      answer.conditions.map(({ code }) => code);

    it('follows the active chronic problems: G0, G1, G2, and G1 again once one is resolved', async () => {
      const id = await patient();
      expect((await risk(id)).data).toEqual({ level: 'G0', conditions: [] });

      const hypertension = await add(id, {
        code: 'I10',
        startedOn: '2026-01-01',
      });
      expect((await risk(id)).data).toMatchObject({ level: 'G1' });

      // An acute diagnosis is a problem too, but it adds nothing to the risk.
      await add(id, { code: 'J06.9' });
      expect((await risk(id)).data).toMatchObject({ level: 'G1' });

      await add(id, { code: 'E11.9' });
      const two = (await risk(id)).data;
      expect(two.level).toBe('G2');
      expect(codesOf(two)).toEqual(['E11.9', 'I10']);

      await resolve(id, hypertension.body.data!.id, {
        resolvedOn: '2026-02-01',
      });
      const one = (await risk(id)).data;
      expect(one.level).toBe('G1');
      expect(codesOf(one)).toEqual(['E11.9']);
    });

    it('counts a resolved code again once it is active again', async () => {
      const id = await patient();
      const first = await add(id, { code: 'I10', startedOn: '2026-01-01' });
      await resolve(id, first.body.data!.id, { resolvedOn: '2026-02-01' });
      expect((await risk(id)).data.level).toBe('G0');

      await add(id, { code: 'I10', startedOn: '2026-03-01' });

      expect((await risk(id)).data).toMatchObject({ level: 'G1' });
    });

    it('reaches G3 from three chronic problems', async () => {
      const id = await patient();
      for (const code of ['I10', 'E11.9', 'J45.9'])
        await add(id, { code, startedOn: '2026-01-01' });

      const answer = (await risk(id)).data;

      expect(answer.level).toBe('G3');
      expect(codesOf(answer)).toEqual(['E11.9', 'I10', 'J45.9']);
    });

    it('does not count the problems of another patient', async () => {
      const mine = await patient();
      const other = await patient();
      await add(other, { code: 'I10' });
      await add(other, { code: 'E11.9' });

      expect((await risk(mine)).data).toEqual({ level: 'G0', conditions: [] });
    });

    it('reads a passive patient with the same answer', async () => {
      const id = await patient();
      await add(id, { code: 'I10', startedOn: '2026-01-01' });
      const before = (await risk(id)).data;

      await passivate(id);

      const after = await risk(id);
      expect(after.status).toBe(200);
      expect(after.data).toEqual(before);
    });

    it('is not held back by a passivation in flight: reading the risk takes no lock', async () => {
      const id = await patient();
      await add(id, { code: 'I10', startedOn: '2026-01-01' });

      const { waited, result } = await withPassivationInFlight(id, () =>
        risk(id),
      );

      expect(waited).toBe(false);
      expect(result.status).toBe(200);
      expect(result.data.level).toBe('G1');
    });

    it('answers 404 PATIENT_NOT_FOUND for a real patient and a missing one', async () => {
      const real = await patient({ isSimulated: false });
      for (const id of [real, randomUUID()]) {
        const result = await risk(id);

        expect(result.status).toBe(404);
        expect(result.error?.code).toBe('PATIENT_NOT_FOUND');
      }
    });
  });

  describe('the GES guarantees', () => {
    interface GesAnswer {
      guarantees: { code: string; name: string; gesProblem: string }[];
    }
    const ges = async (id: string) => {
      const result = await call('GET', `/patients/${id}/ges`);
      return {
        status: result.status,
        data: result.body.data as unknown as GesAnswer,
        error: result.body.error,
      };
    };
    const codesOf = (answer: GesAnswer) =>
      answer.guarantees.map(({ code }) => code);
    /** The Chile day today, as year, zero-based month and day. */
    const today = () => {
      const [year, month, day] = chileDay(new Date()).split('-').map(Number);
      return { year, month: month - 1, day };
    };
    const born = (date: Date) => date.toISOString().slice(0, 10);

    it('follows the active covered problems: added, an acute one adds nothing, resolved it goes', async () => {
      const id = await patient();
      expect((await ges(id)).data).toEqual({ guarantees: [] });

      const hypertension = await add(id, {
        code: 'I10',
        startedOn: '2026-01-01',
      });
      await add(id, { code: 'R51' });
      await add(id, { code: 'E11.9' });
      const both = (await ges(id)).data;
      expect(codesOf(both)).toEqual(['E11.9', 'I10']);
      expect(both.guarantees[1]).toMatchObject({
        name: 'Hipertensión esencial (primaria)',
        gesProblem:
          'Hipertensión arterial primaria o esencial en personas de 15 años y más',
      });

      await resolve(id, hypertension.body.data!.id, {
        resolvedOn: '2026-02-01',
      });
      expect(codesOf((await ges(id)).data)).toEqual(['E11.9']);
    });

    it('does not map asthma or COPD', async () => {
      const id = await patient();
      await add(id, { code: 'J45.9' });
      await add(id, { code: 'J44.9' });

      expect((await ges(id)).data).toEqual({ guarantees: [] });
    });

    it('applies the age limits on the birthday, on a Chile clock', async () => {
      const { year, month, day } = today();
      // Fifteen today (the day is kept inside every month so it always exists),
      // and fifteen tomorrow, which is still fourteen.
      const fifteenToday = await patient({
        born: born(new Date(Date.UTC(year - 15, month, Math.min(day, 28)))),
      });
      const fifteenTomorrow = await patient({
        born: born(new Date(Date.UTC(year - 15, month, day + 1))),
      });
      for (const id of [fifteenToday, fifteenTomorrow])
        await add(id, { code: 'I10', startedOn: chileDay(new Date()) });

      expect(codesOf((await ges(fifteenToday)).data)).toEqual(['I10']);
      expect((await ges(fifteenTomorrow)).data).toEqual({ guarantees: [] });
    });

    it('guarantees the pneumonia from 65 years and not before', async () => {
      const { year, month, day } = today();
      const sixtyFive = await patient({
        born: born(new Date(Date.UTC(year - 65, month, Math.min(day, 28)))),
      });
      const sixtyFour = await patient({
        born: born(new Date(Date.UTC(year - 64, month, day))),
      });
      for (const id of [sixtyFive, sixtyFour])
        await add(id, { code: 'J18.9', startedOn: chileDay(new Date()) });

      expect(codesOf((await ges(sixtyFive)).data)).toEqual(['J18.9']);
      expect((await ges(sixtyFour)).data).toEqual({ guarantees: [] });
    });

    it('does not count the problems of another patient', async () => {
      const mine = await patient();
      const other = await patient();
      await add(other, { code: 'I10' });

      expect((await ges(mine)).data).toEqual({ guarantees: [] });
    });

    it('reads a passive patient with the same answer', async () => {
      const id = await patient();
      await add(id, { code: 'I10', startedOn: '2026-01-01' });
      const before = (await ges(id)).data;

      await passivate(id);

      const after = await ges(id);
      expect(after.status).toBe(200);
      expect(after.data).toEqual(before);
    });

    it('is not held back by a passivation in flight: reading the guarantees takes no lock', async () => {
      const id = await patient();
      await add(id, { code: 'I10', startedOn: '2026-01-01' });

      const { waited, result } = await withPassivationInFlight(id, () =>
        ges(id),
      );

      expect(waited).toBe(false);
      expect(result.status).toBe(200);
      expect(codesOf(result.data)).toEqual(['I10']);
    });

    it('answers 404 PATIENT_NOT_FOUND for a real patient and a missing one', async () => {
      const real = await patient({ isSimulated: false });
      for (const id of [real, randomUUID()]) {
        const result = await ges(id);

        expect(result.status).toBe(404);
        expect(result.error?.code).toBe('PATIENT_NOT_FOUND');
      }
    });
  });
});
