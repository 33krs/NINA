import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaClient } from '@prisma/client';

// Opt-in like encounter-diagnosis.db.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. It talks to the database directly (no
// service, no HTTP), so the constraints are the only arbiter.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

const day = (label: string) => new Date(`${label}T00:00:00Z`);

suite('patient problems against a real database', () => {
  const run = randomUUID();
  const actorId = randomUUID();
  const otherActorId = randomUUID();
  let prisma: PrismaClient;

  const newPatient = (isSimulated = true) =>
    prisma.patient.create({
      data: {
        rut: `pp-${randomUUID()}`,
        firstName: 'Patient',
        lastName: 'Problem',
        dateOfBirth: new Date('1980-01-01'),
        isSimulated,
      },
    });
  const problem = (
    patientId: string,
    code: string,
    extra: Record<string, unknown> = {},
  ) =>
    prisma.healthProblem.create({
      data: {
        patientId,
        code,
        startedOn: day('2026-03-01'),
        recordedById: actorId,
        ...extra,
      },
    });
  const resolved = (
    patientId: string,
    code: string,
    extra: Record<string, unknown> = {},
  ) =>
    problem(patientId, code, {
      status: 'RESOLVED',
      resolvedOn: day('2026-04-01'),
      resolvedById: otherActorId,
      ...extra,
    });
  const refused = async (action: Promise<unknown>) =>
    action.then(
      () => undefined,
      (error: unknown) => String(error),
    );

  beforeAll(async () => {
    prisma = new PrismaClient({ datasourceUrl: url });
    for (const [id, name] of [
      [actorId, 'a'],
      [otherActorId, 'b'],
    ] as const)
      await prisma.user.create({
        data: {
          id,
          username: `pp${name}${run.slice(0, 8)}`,
          passwordHash: 'not-a-real-hash',
          role: 'STUDENT',
        },
      });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('keeps an active problem with its defaults', async () => {
    const patient = await newPatient();
    const row = await problem(patient.id, 'I10');

    expect(row).toMatchObject({
      patientId: patient.id,
      patientSimulated: true,
      code: 'I10',
      status: 'ACTIVE',
      resolvedOn: null,
      resolvedById: null,
      recordedById: actorId,
    });
    expect(row.startedOn.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    expect(row.recordedAt).toBeInstanceOf(Date);
  });

  it('keeps one active problem per code and several codes at once', async () => {
    const patient = await newPatient();
    await problem(patient.id, 'I10');
    await problem(patient.id, 'E11.9');

    const rows = await prisma.healthProblem.findMany({
      where: { patientId: patient.id },
      orderBy: { code: 'asc' },
    });
    expect(rows.map((row) => row.code)).toEqual(['E11.9', 'I10']);
  });

  it('refuses a second active problem of the same patient and code', async () => {
    const patient = await newPatient();
    await problem(patient.id, 'I10');

    const error = await refused(problem(patient.id, 'I10'));
    expect(error).toMatch(/Unique constraint|HealthProblem_one_active/);
    expect(
      await prisma.healthProblem.count({ where: { patientId: patient.id } }),
    ).toBe(1);
  });

  it('lets two patients have the same active code', async () => {
    const [first, second] = [await newPatient(), await newPatient()];
    await problem(first.id, 'J45.9');
    await problem(second.id, 'J45.9');

    expect(
      await prisma.healthProblem.count({
        where: { patientId: { in: [first.id, second.id] } },
      }),
    ).toBe(2);
  });

  it('keeps resolved problems as history next to a new active one', async () => {
    const patient = await newPatient();
    await resolved(patient.id, 'F32.0');
    await resolved(patient.id, 'F32.0', { resolvedOn: day('2026-05-01') });
    await problem(patient.id, 'F32.0');

    const rows = await prisma.healthProblem.findMany({
      where: { patientId: patient.id },
    });
    expect(rows.map((row) => row.status).sort()).toEqual([
      'ACTIVE',
      'RESOLVED',
      'RESOLVED',
    ]);
  });

  it('refuses to make a resolved problem active again beside an active one', async () => {
    const patient = await newPatient();
    const old = await resolved(patient.id, 'E03.9');
    await problem(patient.id, 'E03.9');

    const error = await refused(
      prisma.healthProblem.update({
        where: { id: old.id },
        data: { status: 'ACTIVE', resolvedOn: null, resolvedById: null },
      }),
    );
    expect(error).toMatch(/Unique constraint|HealthProblem_one_active/);
  });

  it.each([
    'i10',
    'I1',
    'I100',
    'I10.',
    'I10.123',
    'I10,1',
    ' I10',
    'I10 ',
    'I10\n',
    '\nI10',
    'I10\nI11',
    'Ñ10',
    'I١٠',
    '',
  ])('refuses the code %j that is not a CIE-10 code', async (code) => {
    const patient = await newPatient();

    const error = await refused(problem(patient.id, code));
    expect(error).toMatch(/HealthProblem_code_check|check constraint/);
    expect(
      await prisma.healthProblem.count({ where: { patientId: patient.id } }),
    ).toBe(0);
  });

  it('refuses an active problem that carries a resolution', async () => {
    const patient = await newPatient();

    for (const extra of [
      { resolvedOn: day('2026-04-01') },
      { resolvedById: otherActorId },
      { resolvedOn: day('2026-04-01'), resolvedById: otherActorId },
    ]) {
      const error = await refused(problem(patient.id, 'I25.9', extra));
      expect(error).toMatch(/HealthProblem_resolution_check|check constraint/);
    }
    expect(
      await prisma.healthProblem.count({ where: { patientId: patient.id } }),
    ).toBe(0);
  });

  it('refuses a resolved problem without its resolution', async () => {
    const patient = await newPatient();

    for (const extra of [
      { resolvedOn: null },
      { resolvedById: null },
      { resolvedOn: null, resolvedById: null },
    ]) {
      const error = await refused(resolved(patient.id, 'I25.9', extra));
      expect(error).toMatch(/HealthProblem_resolution_check|check constraint/);
    }
    expect(
      await prisma.healthProblem.count({ where: { patientId: patient.id } }),
    ).toBe(0);
  });

  it('accepts a problem resolved the day it started and refuses an earlier one', async () => {
    const patient = await newPatient();
    await resolved(patient.id, 'K30', { resolvedOn: day('2026-03-01') });

    const error = await refused(
      resolved(patient.id, 'K30', { resolvedOn: day('2026-02-28') }),
    );
    expect(error).toMatch(/HealthProblem_resolvedOn_check|check constraint/);
    expect(
      await prisma.healthProblem.count({ where: { patientId: patient.id } }),
    ).toBe(1);
  });

  it('refuses a problem of a real patient and of an unknown patient', async () => {
    const real = await newPatient(false);

    expect(await refused(problem(real.id, 'I10'))).toBeDefined();
    // The composite key alone would accept this one (the real patient has
    // isSimulated = false); only the CHECK on patientSimulated refuses it.
    expect(
      await refused(problem(real.id, 'I10', { patientSimulated: false })),
    ).toMatch(/HealthProblem_patientSimulated_check|check constraint/);
    expect(await refused(problem(randomUUID(), 'I10'))).toBeDefined();
    expect(
      await prisma.healthProblem.count({ where: { patientId: real.id } }),
    ).toBe(0);
  });

  it('refuses a problem of a patient that is not flagged simulated', async () => {
    const patient = await newPatient();

    const error = await refused(
      problem(patient.id, 'I10', { patientSimulated: false }),
    );
    expect(error).toBeDefined();
  });

  it('refuses an unknown author or resolver', async () => {
    const patient = await newPatient();

    expect(
      await refused(problem(patient.id, 'I10', { recordedById: randomUUID() })),
    ).toBeDefined();
    expect(
      await refused(
        resolved(patient.id, 'I10', { resolvedById: randomUUID() }),
      ),
    ).toBeDefined();
    expect(
      await prisma.healthProblem.count({ where: { patientId: patient.id } }),
    ).toBe(0);
  });

  it('refuses to delete a patient or an author that has a problem', async () => {
    const patient = await newPatient();
    const author = await prisma.user.create({
      data: {
        username: `ppd${randomUUID().slice(0, 8)}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await problem(patient.id, 'I10', { recordedById: author.id });

    expect(
      await refused(prisma.patient.delete({ where: { id: patient.id } })),
    ).toBeDefined();
    expect(
      await refused(prisma.user.delete({ where: { id: author.id } })),
    ).toBeDefined();
    expect(
      await prisma.healthProblem.count({ where: { patientId: patient.id } }),
    ).toBe(1);
  });
});
