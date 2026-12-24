import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { URL } from 'node:url';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { PrismaService } from '../../prisma/prisma.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// "Completing an encounter needs a diagnosis" (docs/encounter-diagnosis.md),
// derived from the spec by an independent verifier rather than from the
// implementation: opt-in like the other live specs, against a private loopback
// database that already ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

const ORIGIN = 'https://localhost:3001';
const NEEDS_ONE =
  'diagnoses must have at least one entry to complete the encounter';
const principal = (code: string) => ({ code, isPrincipal: true });
const secondary = (code: string) => ({ code, isPrincipal: false });

suite(
  'completing an encounter needs a diagnosis, over HTTP against a real database',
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
        body: JSON.stringify(body ?? {}),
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
            rut: `vf-${run}-${seq++}`,
            firstName: 'Verify',
            lastName: `Completion-${run}`,
            dateOfBirth: new Date('1990-01-01'),
            isSimulated: true,
            ...extra,
          },
        })
      ).id;
    const appointment = async (patientId: string) => {
      const startTime = new Date(Date.UTC(2037, 0, 1) + seq++ * 30 * 60 * 1000);
      return (
        await prisma.appointment.create({
          data: {
            patientId,
            professionalId: professionalIdOf(`vf-${run}`),
            startTime,
            endTime: new Date(startTime.getTime() + 30 * 60 * 1000),
            status: 'CONFIRMED',
          },
        })
      ).id;
    };
    /** An encounter written straight to the database, whatever its status or diagnoses. */
    const seed = async (
      status: 'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED',
      diagnoses: [string, boolean][] = [],
      patientId?: string,
    ) => {
      const encounter = await prisma.encounter.create({
        data: {
          patientId: patientId ?? (await patient()),
          professionalId: professionalIdOf(`vf-${run}`),
          date: new Date('2036-01-01T10:00:00Z'),
          status,
          soapSubjective: 'original',
        },
      });
      for (const [code, isPrincipal] of diagnoses)
        await prisma.encounterDiagnosis.create({
          data: { encounterId: encounter.id, code, isPrincipal },
        });
      return encounter.id;
    };
    const hash = async (id: string) =>
      (
        await prisma.$queryRaw<{ h: string }[]>`
        SELECT md5(t::text) AS h FROM "Encounter" t WHERE id = ${id}`
      )[0].h;
    const codes = async (id: string) =>
      (
        await prisma.encounterDiagnosis.findMany({
          where: { encounterId: id },
          orderBy: { code: 'asc' },
        })
      ).map((row) => row.code);
    const statusOf = async (id: string) =>
      (await prisma.encounter.findUniqueOrThrow({ where: { id } })).status;
    const refusal = {
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: NEEDS_ONE,
      details: [{ field: 'diagnoses', message: NEEDS_ONE }],
    };

    beforeAll(async () => {
      prisma = new PrismaService({ datasourceUrl: url });
      await seedProfessional(prisma, `vf-${run}`);
      await prisma.$executeRaw`INSERT INTO "User" ("id", "username", "passwordHash", "role", "updatedAt") VALUES (${userId}::uuid, ${`vf.${run}`}, 'x', 'STUDENT'::"UserRole", now())`;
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

    // S1, S2
    it.each([
      ['not sent', {}],
      ['an empty list', { diagnoses: [] }],
      ['an empty list with text', { diagnoses: [], soapSubjective: 'text' }],
    ])(
      'POST COMPLETED with %s answers the exact 400, stores nothing and leaves the appointment free',
      async (_name, extra) => {
        const appointmentId = await appointment(await patient());

        const refused = await call('POST', '/encounters', {
          appointmentId,
          status: 'COMPLETED',
          ...extra,
        });

        expect(refused.status).toBe(400);
        expect(refused.body).toEqual({ error: refusal });
        expect(await prisma.encounter.count({ where: { appointmentId } })).toBe(
          0,
        );
        const later = await call('POST', '/encounters', {
          appointmentId,
          status: 'COMPLETED',
          diagnoses: [principal('I10')],
        });
        expect(later.status).toBe(201);
        expect(later.body.data.diagnoses).toHaveLength(1);
      },
    );

    // S1: the rules of the list itself keep their own message first
    it.each([
      [
        'no principal',
        [secondary('I10')],
        'diagnoses must have exactly one principal diagnosis',
      ],
      [
        'a code outside the catalog',
        [principal('ZZZ')],
        'diagnoses.0.code must be a diagnosis of the catalog',
      ],
      [
        'a repeated code',
        [principal('I10'), secondary('I10')],
        'diagnoses.1.code must not repeat another diagnosis',
      ],
    ])(
      'a COMPLETED write with %s answers that message, not the completion one',
      async (_name, list, message) => {
        const create = await call('POST', '/encounters', {
          appointmentId: await appointment(await patient()),
          status: 'COMPLETED',
          diagnoses: list,
        });
        const id = await seed('IN_PROGRESS');
        const before = await hash(id);
        const edit = await call('PATCH', `/encounters/${id}`, {
          status: 'COMPLETED',
          diagnoses: list,
        });

        for (const answer of [create, edit]) {
          expect(answer.status).toBe(400);
          expect(answer.body.error.message).toBe(message);
        }
        expect(await hash(id)).toBe(before);
      },
    );

    // S3
    it.each([
      ['no list', { status: 'COMPLETED' }],
      [
        'no list and new text',
        { status: 'COMPLETED', soapSubjective: 'new', soapPlan: 'plan' },
      ],
      ['an empty list', { status: 'COMPLETED', diagnoses: [] }],
      [
        'an empty list and new text',
        { status: 'COMPLETED', soapSubjective: 'new', diagnoses: [] },
      ],
    ])(
      'PATCH COMPLETED on an encounter with none, %s: the exact 400 and the whole row untouched',
      async (_name, body) => {
        for (const from of ['SCHEDULED', 'IN_PROGRESS', 'CANCELLED'] as const) {
          const id = await seed(from);
          const before = await hash(id);

          const refused = await call('PATCH', `/encounters/${id}`, body);

          expect(refused.status).toBe(400);
          expect(refused.body).toEqual({ error: refusal });
          expect(await hash(id)).toBe(before);
          expect(await statusOf(id)).toBe(from);
        }
      },
    );

    it('PATCH COMPLETED with no list counts the stored diagnoses, even only secondary ones, and keeps them', async () => {
      const withBoth = await seed('IN_PROGRESS', [
        ['E11.9', true],
        ['I10', false],
      ]);
      const onlySecondary = await seed('IN_PROGRESS', [['I10', false]]);

      const first = await call('PATCH', `/encounters/${withBoth}`, {
        status: 'COMPLETED',
        soapPlan: 'done',
      });
      const second = await call('PATCH', `/encounters/${onlySecondary}`, {
        status: 'COMPLETED',
      });

      expect(first.status).toBe(200);
      expect(first.body.data.status).toBe('COMPLETED');
      expect(await codes(withBoth)).toEqual(['E11.9', 'I10']);
      expect(second.status).toBe(200);
      expect(await codes(onlySecondary)).toEqual(['I10']);
    });

    it('PATCH COMPLETED with a list replaces what was stored', async () => {
      const id = await seed('IN_PROGRESS', [['I10', true]]);

      const edited = await call('PATCH', `/encounters/${id}`, {
        status: 'COMPLETED',
        diagnoses: [principal('K30'), secondary('E11.9')],
      });

      expect(edited.status).toBe(200);
      expect(await codes(id)).toEqual(['E11.9', 'K30']);
    });

    // S3, S6: precedence
    it('a completed encounter answers 409 whatever the status-only body says, and is never touched (legacy ones included)', async () => {
      for (const stored of [[['I10', true]] as [string, boolean][], []]) {
        const id = await seed('COMPLETED', stored);
        const before = await hash(id);
        for (const body of [
          { status: 'COMPLETED' },
          { status: 'COMPLETED', soapSubjective: 'x' },
          { status: 'IN_PROGRESS' },
          {},
          { diagnoses: [principal('K30')] },
          { diagnoses: [] },
        ]) {
          const answer = await call('PATCH', `/encounters/${id}`, body);
          expect([body, answer.status, answer.body.error?.code]).toEqual([
            body,
            409,
            'ENCOUNTER_COMPLETED',
          ]);
        }
        expect(await hash(id)).toBe(before);
        expect(await codes(id)).toEqual(stored.map(([code]) => code));
      }
    });

    it('a real patient encounter answers 404 and a passive patient 409 PATIENT_PASSIVE, for a completion with and without diagnoses', async () => {
      const real = await patient({ isSimulated: false });
      const passive = await patient({
        status: 'PASSIVE',
        statusChangedAt: new Date(),
      });
      for (const [owner, status, code] of [
        [real, 404, 'ENCOUNTER_NOT_FOUND'],
        [passive, 409, 'PATIENT_PASSIVE'],
      ] as const) {
        for (const stored of [[], [['I10', true]]] as [string, boolean][][]) {
          const id = await seed('IN_PROGRESS', stored, owner);
          const before = await hash(id);
          for (const body of [
            { status: 'COMPLETED' },
            { status: 'COMPLETED', diagnoses: [principal('K30')] },
          ]) {
            const answer = await call('PATCH', `/encounters/${id}`, body);
            expect([status, code]).toEqual([
              answer.status,
              answer.body.error.code,
            ]);
          }
          expect(await hash(id)).toBe(before);
        }
      }
    });

    // S4
    it('the other statuses are created and edited with no diagnoses, and their list can be cleared', async () => {
      for (const status of ['SCHEDULED', 'IN_PROGRESS', 'CANCELLED']) {
        for (const extra of [{}, { diagnoses: [] }]) {
          const created = await call('POST', '/encounters', {
            appointmentId: await appointment(await patient()),
            status,
            ...extra,
          });
          expect([status, created.status]).toEqual([status, 201]);
        }
        const id = await seed('IN_PROGRESS', [['I10', true]]);
        const cleared = await call('PATCH', `/encounters/${id}`, {
          status,
          diagnoses: [],
        });
        expect([status, cleared.status]).toEqual([status, 200]);
        expect(await codes(id)).toEqual([]);
        const statusOnly = await call('PATCH', `/encounters/${id}`, { status });
        expect([status, statusOnly.status]).toEqual([status, 200]);
      }
    });

    // S5 (a)
    it('a completion with no list waits for a clear that is in flight, then refuses and leaves the encounter open', async () => {
      const id = await seed('IN_PROGRESS', [
        ['I10', true],
        ['K30', false],
      ]);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const holding = new Promise<void>((resolve) => (locked = resolve));
      const clear = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "Encounter" WHERE "id" = ${id} FOR NO KEY UPDATE`;
          await tx.encounterDiagnosis.deleteMany({
            where: { encounterId: id },
          });
          locked();
          await gate;
        },
        { timeout: 30000 },
      );
      await holding;
      let settled = false;
      const completion = call('PATCH', `/encounters/${id}`, {
        status: 'COMPLETED',
      }).then((answer) => {
        settled = true;
        return answer;
      });
      await sleep(600);
      const waited = !settled;
      release();
      await clear;
      const answer = await completion;

      expect(waited).toBe(true);
      expect(answer.status).toBe(400);
      expect(answer.body.error.message).toBe(NEEDS_ONE);
      expect(await statusOf(id)).toBe('IN_PROGRESS');
    });

    // S5 (b)
    it('never leaves a COMPLETED encounter with no diagnosis when a completion races a clear, a replacement or another completion', async () => {
      const ids: string[] = [];
      const rounds = async (
        stored: [string, boolean][],
        writes: ((id: string) => Promise<{ status: number }>)[],
      ) => {
        for (let round = 0; round < 25; round++) {
          const id = await seed('IN_PROGRESS', stored);
          ids.push(id);
          const answers = await Promise.all(
            writes.map(async (write) => {
              await sleep(Math.floor(Math.random() * 4));
              return write(id);
            }),
          );
          for (const answer of answers) expect(answer.status).toBeLessThan(500);
        }
      };
      const complete = (id: string) =>
        call('PATCH', `/encounters/${id}`, { status: 'COMPLETED' });
      const clear = (id: string) =>
        call('PATCH', `/encounters/${id}`, { diagnoses: [] });
      const replace = (id: string) =>
        call('PATCH', `/encounters/${id}`, { diagnoses: [principal('K30')] });
      const completeWith = (id: string) =>
        call('PATCH', `/encounters/${id}`, {
          status: 'COMPLETED',
          diagnoses: [principal('E11.9')],
        });

      await rounds([['I10', true]], [complete, clear]);
      await rounds([['I10', true]], [complete, replace]);
      await rounds([['I10', true]], [complete, complete]);
      await rounds([['I10', true]], [completeWith, clear]);
      await rounds([], [completeWith, clear]);

      const broken = await prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM "Encounter" e
      WHERE e.id = ANY(${ids}::text[]) AND e.status = 'COMPLETED'
        AND NOT EXISTS (SELECT 1 FROM "EncounterDiagnosis" d WHERE d."encounterId" = e.id)`;
      expect(broken).toEqual([]);
    }, 120000);
  },
);
