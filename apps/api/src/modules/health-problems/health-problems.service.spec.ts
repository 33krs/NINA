import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';
import { HealthProblemsService } from './health-problems.service';

const PATIENT = '44444444-4444-4444-8444-444444444444';
const ACTOR = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const PROBLEM = '88888888-8888-4888-8888-888888888888';
// 2026-12-20 02:00 UTC is still the 19th on a Chile clock (UTC-3).
const AFTER_MIDNIGHT_UTC = new Date('2026-12-20T02:00:00.000Z');

type Rows = { status: string; startedOn: string }[];

/** The service over a database double that records the order of its queries. */
function setup() {
  const calls: string[] = [];
  const lock = { status: 'ACTIVE' as 'ACTIVE' | 'PASSIVE', found: true };
  const problemRows = jest.fn<() => Promise<Rows>>(async () => [
    { status: 'ACTIVE', startedOn: '2026-03-01' },
  ]);
  const prisma = {
    patient: {
      findUnique: jest.fn(async () => ({
        dateOfBirth: new Date('1980-05-10T00:00:00.000Z'),
      })),
    },
    healthProblem: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.push('create');
        return {
          id: PROBLEM,
          status: 'ACTIVE',
          resolvedOn: null,
          ...data,
        };
      }),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        calls.push('update');
        return {
          id: PROBLEM,
          code: 'I10',
          startedOn: new Date('2026-03-01T00:00:00.000Z'),
          ...data,
        };
      }),
      findMany: jest.fn(async () => []),
      count: jest.fn(async () => 0),
    },
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      const text = strings.join('?');
      if (text.includes('FROM "Patient"')) {
        calls.push('patient lock');
        return lock.found ? [{ status: lock.status }] : [];
      }
      calls.push('problem lock');
      return problemRows();
    }),
    $transaction: jest.fn(async (work: unknown) =>
      typeof work === 'function'
        ? (work as (tx: unknown) => Promise<unknown>)(prisma)
        : Promise.all(work as Promise<unknown>[]),
    ),
  };
  const service = new HealthProblemsService(prisma as unknown as PrismaService);
  return { service, prisma, calls, lock, problemRows };
}

const refusal = async (action: Promise<unknown>) =>
  action.then(
    () => undefined,
    (error: { getStatus(): number; getResponse(): unknown }) => ({
      status: error.getStatus(),
      response: error.getResponse() as {
        code?: string;
        details?: { field: string; message: string }[];
      },
    }),
  );

describe('HealthProblemsService.add', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(() => {
    env = setup();
  });

  it('locks the patient before it reads or writes anything else', async () => {
    await env.service.add(PATIENT, { code: 'I10' }, ACTOR);

    expect(env.calls).toEqual(['patient lock', 'create']);
  });

  it('starts the problem today on a Chile clock when no day is given', async () => {
    await env.service.add(PATIENT, { code: 'I10' }, ACTOR, AFTER_MIDNIGHT_UTC);

    expect(env.prisma.healthProblem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          patientId: PATIENT,
          code: 'I10',
          startedOn: new Date('2026-12-19T00:00:00.000Z'),
          recordedById: ACTOR,
        },
      }),
    );
  });

  it('keeps the day the client gives', async () => {
    const view = await env.service.add(
      PATIENT,
      { code: 'E11.9', startedOn: '2026-03-01' },
      ACTOR,
      AFTER_MIDNIGHT_UTC,
    );

    expect(view).toMatchObject({
      code: 'E11.9',
      status: 'ACTIVE',
      startedOn: '2026-03-01',
      resolvedOn: null,
    });
  });

  it('accepts the day of birth and refuses the day before it', async () => {
    await env.service.add(
      PATIENT,
      { code: 'I10', startedOn: '1980-05-10' },
      ACTOR,
    );
    env.prisma.healthProblem.create.mockClear();

    const result = await refusal(
      env.service.add(PATIENT, { code: 'I10', startedOn: '1980-05-09' }, ACTOR),
    );
    expect(result?.status).toBe(400);
    expect(result?.response.details).toEqual([
      {
        field: 'startedOn',
        message: 'startedOn must not be before the patient was born',
      },
    ]);
    expect(env.prisma.healthProblem.create).not.toHaveBeenCalled();
  });

  it('refuses what is wrong before it opens a transaction', async () => {
    const result = await refusal(
      env.service.add(
        PATIENT,
        { code: 'ZZZ', startedOn: '2027-01-01' },
        ACTOR,
        AFTER_MIDNIGHT_UTC,
      ),
    );

    expect(result?.status).toBe(400);
    expect(result?.response.details?.map(({ field }) => field)).toEqual([
      'code',
      'startedOn',
    ]);
    expect(env.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('answers 404 for a missing or real patient and 409 for a passive one', async () => {
    env.lock.found = false;
    expect(
      (await refusal(env.service.add(PATIENT, { code: 'I10' }, ACTOR)))
        ?.response.code,
    ).toBe('PATIENT_NOT_FOUND');

    env.lock.found = true;
    env.lock.status = 'PASSIVE';
    const passive = await refusal(
      env.service.add(PATIENT, { code: 'I10' }, ACTOR),
    );
    expect(passive).toMatchObject({
      status: 409,
      response: { code: 'PATIENT_PASSIVE' },
    });
    expect(env.prisma.healthProblem.create).not.toHaveBeenCalled();
  });

  it('answers 409 PROBLEM_ALREADY_ACTIVE when the database finds the code active', async () => {
    env.prisma.healthProblem.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    const result = await refusal(
      env.service.add(PATIENT, { code: 'I10' }, ACTOR),
    );
    expect(result).toMatchObject({
      status: 409,
      response: { code: 'PROBLEM_ALREADY_ACTIVE' },
    });
  });

  it('lets any other database error through', async () => {
    env.prisma.healthProblem.create.mockRejectedValueOnce(new Error('boom'));

    await expect(
      env.service.add(PATIENT, { code: 'I10' }, ACTOR),
    ).rejects.toThrow('boom');
  });
});

describe('HealthProblemsService.resolve', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(() => {
    env = setup();
  });

  it('locks the patient, then the problem row, then writes', async () => {
    await env.service.resolve(PATIENT, PROBLEM, {}, ACTOR);

    expect(env.calls).toEqual(['patient lock', 'problem lock', 'update']);
  });

  it('resolves today on a Chile clock when no day is given', async () => {
    await env.service.resolve(PATIENT, PROBLEM, {}, ACTOR, AFTER_MIDNIGHT_UTC);

    expect(env.prisma.healthProblem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: PROBLEM },
        data: {
          status: 'RESOLVED',
          resolvedOn: new Date('2026-12-19T00:00:00.000Z'),
          resolvedById: ACTOR,
        },
      }),
    );
  });

  it('accepts the day the problem started and refuses the day before it', async () => {
    await env.service.resolve(
      PATIENT,
      PROBLEM,
      { resolvedOn: '2026-03-01' },
      ACTOR,
    );
    env.prisma.healthProblem.update.mockClear();

    const result = await refusal(
      env.service.resolve(
        PATIENT,
        PROBLEM,
        { resolvedOn: '2026-02-28' },
        ACTOR,
      ),
    );
    expect(result?.status).toBe(400);
    expect(result?.response.details).toEqual([
      {
        field: 'resolvedOn',
        message: 'resolvedOn must not be before the problem started',
      },
    ]);
    expect(env.prisma.healthProblem.update).not.toHaveBeenCalled();
  });

  it("answers 404 PROBLEM_NOT_FOUND for a problem that is not the patient's", async () => {
    env.problemRows.mockResolvedValueOnce([]);

    const result = await refusal(
      env.service.resolve(PATIENT, PROBLEM, {}, ACTOR),
    );
    expect(result).toMatchObject({
      status: 404,
      response: { code: 'PROBLEM_NOT_FOUND' },
    });
    expect(env.prisma.healthProblem.update).not.toHaveBeenCalled();
  });

  it('answers 409 PROBLEM_ALREADY_RESOLVED for a resolved problem', async () => {
    env.problemRows.mockResolvedValueOnce([
      { status: 'RESOLVED', startedOn: '2026-03-01' },
    ]);

    const result = await refusal(
      env.service.resolve(PATIENT, PROBLEM, {}, ACTOR),
    );
    expect(result).toMatchObject({
      status: 409,
      response: { code: 'PROBLEM_ALREADY_RESOLVED' },
    });
    expect(env.prisma.healthProblem.update).not.toHaveBeenCalled();
  });

  it('answers the patient errors before it looks for the problem', async () => {
    env.lock.status = 'PASSIVE';

    const result = await refusal(
      env.service.resolve(PATIENT, PROBLEM, {}, ACTOR),
    );
    expect(result?.response.code).toBe('PATIENT_PASSIVE');
    expect(env.calls).toEqual(['patient lock']);
  });

  it('refuses a future day before it opens a transaction', async () => {
    const result = await refusal(
      env.service.resolve(
        PATIENT,
        PROBLEM,
        { resolvedOn: '2027-01-01' },
        ACTOR,
        AFTER_MIDNIGHT_UTC,
      ),
    );

    expect(result?.status).toBe(400);
    expect(env.prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('HealthProblemsService.listForPatient', () => {
  it('answers 404 for a missing or real patient without reading problems', async () => {
    const { service, prisma } = setup();
    prisma.patient.findUnique.mockResolvedValueOnce(null as never);

    const result = await refusal(service.listForPatient(PATIENT));
    expect(result).toMatchObject({
      status: 404,
      response: { code: 'PATIENT_NOT_FOUND' },
    });
    expect(prisma.healthProblem.findMany).not.toHaveBeenCalled();
  });

  it('lists active problems first, then resolved ones, 50 to a page', async () => {
    const { service, prisma } = setup();

    await service.listForPatient(PATIENT, 3);

    expect(prisma.healthProblem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { patientId: PATIENT },
        orderBy: [
          { status: 'asc' },
          { resolvedOn: { sort: 'desc', nulls: 'last' } },
          { startedOn: 'desc' },
          { id: 'asc' },
        ],
        skip: 100,
        take: 50,
      }),
    );
  });
});
