import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { type Encounter, type EncounterStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { EncountersService } from './encounters.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The real EncountersService talks to it
// directly, so the guarded write is the only thing deciding who may edit.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

/** The stored row has no `diagnoses`: the answer carries the (empty) list besides it. */
const withoutDiagnoses = ({
  diagnoses,
  ...rest
}: {
  diagnoses: unknown;
  [key: string]: unknown;
}) => {
  expect(diagnoses).toEqual([]);
  return rest;
};

suite('encounter edit guard against a real database', () => {
  const run = randomUUID();
  const simulatedId = randomUUID();
  const realId = randomUUID();
  let prisma: PrismaService;
  let service: EncountersService;

  const open = (
    patientId: string,
    status: EncounterStatus,
    soapPlan: string | null = 'original',
  ) =>
    prisma.encounter.create({
      data: {
        patientId,
        professionalId: professionalIdOf(`enc-${run}`),
        date: new Date('2035-03-01T10:00:00Z'),
        status,
        soapPlan,
      },
    });
  /** An open encounter that already has its diagnosis: completing needs one. */
  const diagnosed = async (patientId: string, status: EncounterStatus) => {
    const encounter = await open(patientId, status);
    await prisma.encounterDiagnosis.create({
      data: { encounterId: encounter.id, code: 'I10', isPrincipal: true },
    });
    return encounter;
  };
  const row = (id: string) =>
    prisma.encounter.findUniqueOrThrow({ where: { id } });
  const failure = async (action: () => Promise<unknown>) =>
    action().then(
      () => undefined,
      (error: unknown) => error,
    );
  const patient = (id: string, isSimulated: boolean) =>
    prisma.patient.create({
      data: {
        id,
        rut: `enc-${run}-${id}`,
        firstName: 'Guard',
        lastName: 'Fixture',
        dateOfBirth: new Date('1990-01-01T00:00:00Z'),
        isSimulated,
      },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `enc-${run}`);
    service = new EncountersService(prisma);
    await patient(simulatedId, true);
    await patient(realId, false);
  });

  afterAll(async () => {
    await prisma.encounter.deleteMany({
      where: { professionalId: professionalIdOf(`enc-${run}`) },
    });
    await prisma.patient.deleteMany({
      where: { rut: { startsWith: `enc-${run}-` } },
    });
    await prisma.$disconnect();
  });

  it.each(['SCHEDULED', 'IN_PROGRESS'] as const)(
    'edits the note and the status of a %s encounter of a simulated patient',
    async (status) => {
      const encounter = await diagnosed(simulatedId, status);

      const updated = await service.update(encounter.id, {
        soapPlan: 'Rest',
        status: 'COMPLETED',
      });

      expect(updated).toMatchObject({
        id: encounter.id,
        soapPlan: 'Rest',
        status: 'COMPLETED',
        diagnoses: [
          {
            code: 'I10',
            name: 'Hipertensión esencial (primaria)',
            isPrincipal: true,
          },
        ],
      });
      expect(await row(encounter.id)).toEqual(
        // The stored row has no `diagnoses`: the answer carries them besides it.
        { ...updated, diagnoses: undefined },
      );
    },
  );

  it('leaves the status and the sections an edit does not send as they were', async () => {
    // The encounter form sends only what the user changed, so a section saved
    // from another tab since the form was opened is not written back.
    const encounter = await prisma.encounter.create({
      data: {
        patientId: simulatedId,
        professionalId: professionalIdOf(`enc-${run}`),
        date: new Date('2035-03-01T10:00:00Z'),
        status: 'IN_PROGRESS',
        symptoms: 'symptoms',
        soapSubjective: 'subjective',
        soapObjective: 'objective',
        soapAssessment: 'assessment',
        soapPlan: 'plan',
      },
    });

    const updated = await service.update(encounter.id, {
      soapObjective: 'objective, edited',
    });

    expect(updated).toMatchObject({
      status: 'IN_PROGRESS',
      symptoms: 'symptoms',
      soapSubjective: 'subjective',
      soapObjective: 'objective, edited',
      soapAssessment: 'assessment',
      soapPlan: 'plan',
    });
    expect(await row(encounter.id)).toEqual(withoutDiagnoses(updated));
  });

  it('empties a section only when it is sent as empty text', async () => {
    const encounter = await open(simulatedId, 'IN_PROGRESS', 'plan');

    const updated = await service.update(encounter.id, { soapPlan: '' });

    expect(updated).toMatchObject({ status: 'IN_PROGRESS', soapPlan: '' });
    expect(await row(encounter.id)).toEqual(withoutDiagnoses(updated));
  });

  it('refuses a completed encounter with 409 and leaves the row untouched', async () => {
    const encounter = await open(simulatedId, 'COMPLETED');
    const before = await row(encounter.id);

    const error = await failure(() =>
      service.update(encounter.id, { soapPlan: 'Late', status: 'SCHEDULED' }),
    );

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'ENCOUNTER_COMPLETED',
    });
    expect(await row(encounter.id)).toEqual(before);
  });

  it.each(['SCHEDULED', 'COMPLETED'] as const)(
    'answers the same 404 for a %s encounter of a real patient and leaves it untouched',
    async (status) => {
      const encounter = await open(realId, status);
      const before = await row(encounter.id);

      const error = await failure(() =>
        service.update(encounter.id, { soapPlan: 'Leak' }),
      );

      // A real patient behaves as absent: nothing tells it from a missing id,
      // and its completion state is not disclosed.
      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).getResponse()).toMatchObject({
        code: 'ENCOUNTER_NOT_FOUND',
      });
      expect(await row(encounter.id)).toEqual(before);
    },
  );

  it('answers 404 for an id that does not exist', async () => {
    const error = await failure(() =>
      service.update(randomUUID(), { soapPlan: 'x' }),
    );

    expect(error).toBeInstanceOf(NotFoundException);
  });

  it('answers 404, not 409, when the patient is reclassified as real mid-flight', async () => {
    const reclassified = randomUUID();
    await patient(reclassified, true);
    const encounter = await open(reclassified, 'IN_PROGRESS');
    await prisma.patient.update({
      where: { id: reclassified },
      data: { isSimulated: false },
    });

    const error = await failure(() =>
      service.update(encounter.id, { soapPlan: 'x' }),
    );

    expect(error).toBeInstanceOf(NotFoundException);
    expect(await row(encounter.id)).toMatchObject({ soapPlan: 'original' });
  });

  // Completion and an edit race for the same open encounter. The completion
  // writes the plan too, so any edit that lands after it would leave the plan
  // as 'edit'. The guard makes that impossible: either the edit lands first and
  // the completion overwrites it, or the edit is refused.
  it('never lets an edit land after a concurrent completion', async () => {
    const rounds = 100;
    let refused = 0;
    for (let round = 0; round < rounds; round++) {
      const encounter = await diagnosed(simulatedId, 'IN_PROGRESS');
      const [edit, completion] = await Promise.allSettled([
        service.update(encounter.id, { soapPlan: 'edit' }),
        service.update(encounter.id, {
          status: 'COMPLETED',
          soapPlan: 'closed',
        }),
      ]);

      const final: Encounter = await row(encounter.id);
      expect(completion.status).toBe('fulfilled');
      expect(final).toMatchObject({ status: 'COMPLETED', soapPlan: 'closed' });
      if (edit.status === 'rejected') {
        refused++;
        expect(edit.reason).toBeInstanceOf(ConflictException);
      }
    }
    // Both orders are legal; the invariant above is what must always hold.
    expect(refused).toBeLessThanOrEqual(rounds);
  });
});
