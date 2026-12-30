import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import type { AddressInfo } from 'node:net';
import { AppModule } from '../../app.module';
import { BrowserRequestPolicy } from '../auth/browser-request-policy';
import { PrismaService } from '../../prisma/prisma.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like patient-gestation-http.db.spec.ts: a private loopback database
// that already ran `prisma migrate deploy`. The whole application answers over
// HTTP on the real schema (docs/encounter-diagnosis.md, S1, S4, S5, S6).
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
const codes = (list?: Diagnosis[]) =>
  list?.map((diagnosis) => [diagnosis.code, diagnosis.isPrincipal]);

suite('encounter diagnoses over HTTP against a real database', () => {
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
  /** The whole stored row, so "left as it was" includes every column. */
  const stored = async (id: string) =>
    (
      await prisma.$queryRaw<{ row: string }[]>`
        SELECT t::text AS row FROM "Encounter" t WHERE id = ${id}`
    )[0].row;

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

  it('creates an encounter with its diagnoses: the principal first, then by code, each with its name', async () => {
    const created = await encounter([
      secondary('K30'),
      principal('E11.9'),
      secondary('I10'),
    ]);

    expect(created.diagnoses).toEqual([
      {
        code: 'E11.9',
        name: 'Diabetes mellitus tipo 2, sin complicaciones',
        isPrincipal: true,
      },
      {
        code: 'I10',
        name: 'Hipertensión esencial (primaria)',
        isPrincipal: false,
      },
      { code: 'K30', name: 'Dispepsia', isPrincipal: false },
    ]);
    expect(await rows(created.id)).toEqual([
      ['E11.9', true],
      ['I10', false],
      ['K30', false],
    ]);
  });

  it('keeps one written by hand without a code, through a create and an edit', async () => {
    const created = await encounter([
      { text: '  Dolor   de mochila ', isPrincipal: true },
      secondary('I10'),
    ]);

    expect(created.diagnoses).toEqual([
      { code: null, name: 'Dolor de mochila', isPrincipal: true },
      {
        code: 'I10',
        name: 'Hipertensión esencial (primaria)',
        isPrincipal: false,
      },
    ]);

    const edited = await edit(created.id, {
      diagnoses: [{ text: 'Mareo al levantarse', isPrincipal: true }],
      status: 'COMPLETED',
    });

    expect(edited.status).toBe(200);
    expect(edited.body.data?.diagnoses).toEqual([
      { code: null, name: 'Mareo al levantarse', isPrincipal: true },
    ]);
    expect(
      await prisma.encounterDiagnosis.findMany({
        where: { encounterId: created.id },
        select: { code: true, text: true },
      }),
    ).toEqual([{ code: null, text: 'Mareo al levantarse' }]);
  });

  it('holds in the database one code or one text, and a text once', async () => {
    const { id } = await encounter([{ text: 'Mareo', isPrincipal: true }]);
    const add = (data: { code?: string; text?: string }) =>
      prisma.encounterDiagnosis.create({
        data: { encounterId: id, isPrincipal: false, ...data },
      });

    await expect(add({ code: 'I10', text: 'x' })).rejects.toThrow(
      /EncounterDiagnosis_written_check/,
    );
    await expect(add({})).rejects.toThrow(/EncounterDiagnosis_written_check/);
    await expect(add({ text: ' ' })).rejects.toThrow(
      /EncounterDiagnosis_written_check/,
    );
    await expect(add({ text: 'MAREO' })).rejects.toMatchObject({
      code: 'P2002',
    });
  });

  it('answers an empty list for an encounter created without diagnoses, and nothing else of the answer changes', async () => {
    const created = await encounter();

    expect(created.diagnoses).toEqual([]);
    // Who signed in recorded it; the professional of the appointment attends.
    expect(created.recordedById).toBe(userId);
    expect(
      await prisma.encounter.findUniqueOrThrow({
        where: { id: created.id },
        select: { recordedById: true },
      }),
    ).toEqual({ recordedById: userId });
    expect(Object.keys(created).sort()).toEqual(
      [
        'appointmentId',
        'date',
        'diagnoses',
        'id',
        'patientId',
        'professionalId',
        'recordedById',
        'soapAssessment',
        'soapObjective',
        'soapPlan',
        'symptoms',
        'soapSubjective',
        'status',
      ].sort(),
    );
    expect(await rows(created.id)).toEqual([]);
  });

  it('shows the diagnoses in the history of the patient, in the same shape', async () => {
    const own = await patient();
    const created = await encounter(
      [principal('J06.9'), secondary('R05')],
      own,
    );
    await encounter(undefined, own);

    const history = await call('GET', `/patients/${own}/encounters`);

    const items = history.body.data as unknown as Array<
      NonNullable<Body['data']>
    >;
    expect(items).toHaveLength(2);
    expect(items.find((item) => item.id === created.id)?.diagnoses).toEqual(
      created.diagnoses,
    );
    expect(items.find((item) => item.id !== created.id)?.diagnoses).toEqual([]);
  });

  it('replaces the whole list on edit, and can change the principal', async () => {
    const created = await encounter([principal('I10'), secondary('K30')]);

    const swapped = await edit(created.id, {
      diagnoses: [secondary('I10'), principal('K30'), secondary('R51')],
    });

    expect(swapped.status).toBe(200);
    expect(codes(swapped.body.data?.diagnoses)).toEqual([
      ['K30', true],
      ['I10', false],
      ['R51', false],
    ]);
    expect(await rows(created.id)).toEqual([
      ['I10', false],
      ['K30', true],
      ['R51', false],
    ]);
    const smaller = await edit(created.id, { diagnoses: [principal('R51')] });
    expect(codes(smaller.body.data?.diagnoses)).toEqual([['R51', true]]);
    expect(await rows(created.id)).toEqual([['R51', true]]);
  });

  it('clears the list with an empty one', async () => {
    const created = await encounter([principal('I10')]);

    const cleared = await edit(created.id, { diagnoses: [] });

    expect(cleared.status).toBe(200);
    expect(cleared.body.data?.diagnoses).toEqual([]);
    expect(await rows(created.id)).toEqual([]);
  });

  it('leaves the diagnoses as they were when the edit does not send them, and the text when it only sends them', async () => {
    const created = await encounter([principal('I10'), secondary('K30')]);

    const text = await edit(created.id, { soapPlan: 'a plan' });
    expect(text.body.data?.soapPlan).toBe('a plan');
    expect(codes(text.body.data?.diagnoses)).toEqual([
      ['I10', true],
      ['K30', false],
    ]);
    expect(await rows(created.id)).toEqual([
      ['I10', true],
      ['K30', false],
    ]);

    const before = await stored(created.id);
    const only = await edit(created.id, { diagnoses: [principal('R51')] });
    expect(only.body.data?.soapPlan).toBe('a plan');
    expect(only.body.data?.soapSubjective).toBe('subjective');
    expect(await stored(created.id)).toBe(before);
  });

  it('completes the encounter and writes its diagnoses in one edit, and then freezes both', async () => {
    const created = await encounter([principal('I10')]);

    const done = await edit(created.id, {
      status: 'COMPLETED',
      diagnoses: [principal('E11.9'), secondary('E66.9')],
    });
    expect(done.status).toBe(200);
    expect(codes(done.body.data?.diagnoses)).toEqual([
      ['E11.9', true],
      ['E66.9', false],
    ]);

    const before = await rows(created.id);
    const refused = await edit(created.id, { diagnoses: [principal('K30')] });
    expect(refused.status).toBe(409);
    expect(refused.body.error?.code).toBe('ENCOUNTER_COMPLETED');
    expect(await rows(created.id)).toEqual(before);
  });

  it('refuses every write to the diagnoses of a passive patient and keeps them', async () => {
    const own = await patient();
    const created = await encounter([principal('I10')], own);
    const appointmentId = await appointment(own);
    await call('POST', `/patients/${own}/passivate`);
    const before = await rows(created.id);

    const edited = await edit(created.id, { diagnoses: [principal('K30')] });
    const newOne = await call('POST', '/encounters', {
      appointmentId,
      status: 'IN_PROGRESS',
      diagnoses: [principal('K30')],
    });

    expect(edited.status).toBe(409);
    expect(edited.body.error?.code).toBe('PATIENT_PASSIVE');
    expect(newOne.status).toBe(409);
    expect(newOne.body.error?.code).toBe('PATIENT_PASSIVE');
    expect(await rows(created.id)).toEqual(before);
    expect(await prisma.encounter.count({ where: { appointmentId } })).toBe(0);
    // Reactivated, the same edit goes through.
    await call('POST', `/patients/${own}/reactivate`);
    expect(
      (await edit(created.id, { diagnoses: [principal('K30')] })).status,
    ).toBe(200);
  });

  it('treats the encounter of a real patient, or a missing one, as absent', async () => {
    const real = await patient(false);
    const realEncounter = await prisma.encounter.create({
      data: {
        patientId: real,
        professionalId,
        date: new Date('2036-07-01T08:00:00Z'),
        status: 'IN_PROGRESS',
      },
    });

    for (const id of [realEncounter.id, randomUUID()]) {
      const result = await edit(id, { diagnoses: [principal('I10')] });
      expect(result.status).toBe(404);
      expect(result.body.error?.code).toBe('ENCOUNTER_NOT_FOUND');
    }
    expect(await rows(realEncounter.id)).toEqual([]);
  });

  it('writes nothing when the list is refused, on create or on edit', async () => {
    const created = await encounter([principal('I10')]);
    const appointmentId = await appointment();

    const badEdit = await edit(created.id, {
      soapPlan: 'must not be written',
      diagnoses: [principal('I10'), principal('K30')],
    });
    const badCreate = await call('POST', '/encounters', {
      appointmentId,
      status: 'IN_PROGRESS',
      diagnoses: [principal('X99.9')],
    });

    expect(badEdit.status).toBe(400);
    expect(badCreate.status).toBe(400);
    expect(await rows(created.id)).toEqual([['I10', true]]);
    const plan = await prisma.encounter.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(plan.soapPlan).toBeNull();
    expect(await prisma.encounter.count({ where: { appointmentId } })).toBe(0);
  });

  it('serializes concurrent replacements: all answer 200 and the list is exactly one of them', async () => {
    const created = await encounter([principal('I10')]);
    const lists = ['A09', 'E11.9', 'F32.0', 'J06.9', 'K30', 'M54.5'].map(
      (code, index) => [principal(code), secondary(index % 2 ? 'R05' : 'R51')],
    );

    const results = await Promise.all(
      lists.map((diagnoses) => edit(created.id, { diagnoses })),
    );

    expect(results.map((result) => result.status)).toEqual(
      lists.map(() => 200),
    );
    const final = await rows(created.id);
    expect(
      lists.map((list) =>
        list.map(({ code, isPrincipal }) => [code, isPrincipal]).sort(),
      ),
    ).toContainEqual(final);
  });

  describe('completing an encounter needs a diagnosis', () => {
    const NEEDED =
      'diagnoses must have at least one entry to complete the encounter';
    const refusedAsNeeded = (result: { status: number; body: Body }) => {
      expect(result.status).toBe(400);
      expect(result.body.error).toMatchObject({
        code: 'VALIDATION_FAILED',
        message: NEEDED,
        details: [{ field: 'diagnoses', message: NEEDED }],
      });
    };

    it('refuses to create a completed encounter with no diagnosis, stores nothing and leaves the appointment free', async () => {
      const appointmentId = await appointment();
      for (const diagnoses of [undefined, []]) {
        refusedAsNeeded(
          await call('POST', '/encounters', {
            appointmentId,
            status: 'COMPLETED',
            ...(diagnoses === undefined ? {} : { diagnoses }),
          }),
        );
      }
      expect(await prisma.encounter.count({ where: { appointmentId } })).toBe(
        0,
      );

      const created = await call('POST', '/encounters', {
        appointmentId,
        status: 'COMPLETED',
        diagnoses: [principal('I10')],
      });

      expect(created.status).toBe(201);
      expect(created.body.data).toMatchObject({ status: 'COMPLETED' });
      expect(codes(created.body.data?.diagnoses)).toEqual([['I10', true]]);
      expect(await rows(created.body.data!.id!)).toEqual([['I10', true]]);
    });

    it('refuses to complete an encounter with no diagnosis and rolls the write back: the status and every column stay', async () => {
      const created = await encounter();
      const before = await stored(created.id);

      refusedAsNeeded(
        await edit(created.id, {
          status: 'COMPLETED',
          soapPlan: 'Written with the completion',
        }),
      );
      refusedAsNeeded(
        await edit(created.id, { status: 'COMPLETED', diagnoses: [] }),
      );

      expect(await stored(created.id)).toBe(before);
      expect(await rows(created.id)).toEqual([]);
      // The encounter is still open: sending the diagnosis with the completion works.
      const completed = await edit(created.id, {
        status: 'COMPLETED',
        diagnoses: [principal('I10')],
      });
      expect(completed.status).toBe(200);
      expect(completed.body.data).toMatchObject({ status: 'COMPLETED' });
      expect(await rows(created.id)).toEqual([['I10', true]]);
    });

    it('completes an encounter with the diagnoses it already has, and keeps them', async () => {
      const created = await encounter([principal('I10'), secondary('K30')]);

      const completed = await edit(created.id, {
        status: 'COMPLETED',
        soapPlan: 'Rest',
      });

      expect(completed.status).toBe(200);
      expect(completed.body.data).toMatchObject({
        status: 'COMPLETED',
        soapPlan: 'Rest',
      });
      expect(codes(completed.body.data?.diagnoses)).toEqual([
        ['I10', true],
        ['K30', false],
      ]);
      expect(await rows(created.id)).toEqual([
        ['I10', true],
        ['K30', false],
      ]);
    });

    it('asks nothing of an open or cancelled encounter: no diagnosis, a cleared list, any status', async () => {
      for (const status of ['SCHEDULED', 'IN_PROGRESS', 'CANCELLED']) {
        const result = await call('POST', '/encounters', {
          appointmentId: await appointment(),
          status,
        });
        expect(result.status).toBe(201);
        expect(result.body.data).toMatchObject({ status, diagnoses: [] });
      }
      const created = await encounter([principal('I10')]);
      for (const body of [
        { diagnoses: [] },
        { status: 'CANCELLED' },
        { status: 'SCHEDULED', diagnoses: [] },
      ])
        expect((await edit(created.id, body)).status).toBe(200);
      expect(await rows(created.id)).toEqual([]);
    });

    it('leaves a completed encounter that has no diagnosis as it is: completed and frozen', async () => {
      const legacy = (
        await prisma.encounter.create({
          data: {
            patientId,
            professionalId,
            date: new Date('2030-01-01T10:00:00.000Z'),
            status: 'COMPLETED',
            soapSubjective: 'recorded before the rule',
          },
        })
      ).id;
      const before = await stored(legacy);

      for (const body of [
        { status: 'COMPLETED' },
        { soapPlan: 'late' },
        { status: 'COMPLETED', diagnoses: [principal('I10')] },
      ]) {
        const result = await edit(legacy, body);
        expect(result.status).toBe(409);
        expect(result.body.error?.code).toBe('ENCOUNTER_COMPLETED');
      }

      expect(await stored(legacy)).toBe(before);
      const history = await call('GET', `/patients/${patientId}/encounters`);
      expect(history.status).toBe(200);
    });
  });
});
