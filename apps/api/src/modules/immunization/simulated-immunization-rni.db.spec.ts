/* global __dirname */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import Ajv from 'ajv';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from 'node:process';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import { buildRniPayload } from './rni-payload';
import { SimulatedImmunizationPostgresRepository } from './simulated-immunization-postgres';
import { createSimulatedImmunizationDatabase } from './simulated-immunization.module';

// Opt-in like appointments.live.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`. The repository runs with the same
// database adapter the module wires, so the migration, the payload and the
// transaction are exercised together.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

const schema = (() => {
  const doc = readFileSync(
    join(__dirname, '../../../../../docs/rni-payload.md'),
    'utf8',
  );
  const section = doc.slice(doc.indexOf('## JSON Schema'));
  return JSON.parse(section.match(/```json\n([\s\S]*?)\n```/)![1]) as object;
})();

suite('simulated immunization RNI payload against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const simulatedId = randomUUID();
  const realId = randomUUID();
  let actorId: string;
  let prisma: PrismaService;
  let repository: SimulatedImmunizationPostgresRepository;
  const validate = new Ajv({ strict: true }).compile(schema);

  const stored = (id: string) =>
    prisma.simulatedImmunization.findUnique({ where: { id } });
  const events = (patientId: string) =>
    prisma.simulationAuditEvent.count({ where: { patientId } });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    repository = new SimulatedImmunizationPostgresRepository(
      createSimulatedImmunizationDatabase(prisma),
    );
    actorId = (
      await prisma.user.create({
        data: {
          username: `rni-${run}`,
          passwordHash: 'not-a-real-hash',
          role: 'STUDENT',
        },
      })
    ).id;
    for (const [id, isSimulated] of [
      [simulatedId, true],
      [realId, false],
    ] as const) {
      await prisma.patient.create({
        data: {
          id,
          rut: `rni-${run}-${id.slice(0, 4)}`,
          firstName: 'Ana',
          lastName: 'Muñoz',
          dateOfBirth: new Date('1990-05-20T00:00:00.000Z'),
          isSimulated,
        },
      });
    }
  });

  // Audit events are append-only and restrict deleting their patient and
  // actor, so the fixtures stay; every run uses its own ids and names.
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('stores a valid payload with the record and its audit event', async () => {
    const before = await events(simulatedId);
    const input = {
      patientId: simulatedId,
      vaccineCode: 'practice-vaccine',
      dateAdministered: '2026-03-14',
    };

    const created = await repository.insert(input, actorId);

    const row = await stored(created.id);
    const patient = await prisma.patient.findUniqueOrThrow({
      where: { id: simulatedId },
    });
    const expected = buildRniPayload({ id: created.id, ...input }, patient);
    expect(row?.payloadRNI).toEqual(expected);
    expect(created.payloadRNI).toEqual(expected);
    expect(validate(row?.payloadRNI)).toBe(true);
    expect(await events(simulatedId)).toBe(before + 1);
  });

  it('keeps the payload as a snapshot when the patient changes later', async () => {
    const created = await repository.insert(
      {
        patientId: simulatedId,
        vaccineCode: 'snapshot',
        dateAdministered: '2026-03-15',
      },
      actorId,
    );
    await prisma.patient.update({
      where: { id: simulatedId },
      data: { lastName: 'Changed' },
    });

    const row = await stored(created.id);
    expect(
      (row?.payloadRNI as { patient: { lastName: string } }).patient.lastName,
    ).toBe('Muñoz');
    await prisma.patient.update({
      where: { id: simulatedId },
      data: { lastName: 'Muñoz' },
    });
  });

  it('writes neither the record nor the payload when the audit event fails', async () => {
    const before = await prisma.simulatedImmunization.count({
      where: { patientId: simulatedId },
    });

    // An actor that is not a user breaks the audit insert, after the record.
    await expect(
      repository.insert(
        {
          patientId: simulatedId,
          vaccineCode: 'atomic',
          dateAdministered: '2026-03-16',
        },
        randomUUID(),
      ),
    ).rejects.toThrow('SimulationAuditEvent_actorId_fkey');

    expect(
      await prisma.simulatedImmunization.count({
        where: { patientId: simulatedId },
      }),
    ).toBe(before);
  });

  it('answers 404 for a real patient and writes nothing', async () => {
    await expect(
      repository.insert(
        {
          patientId: realId,
          vaccineCode: 'real',
          dateAdministered: '2026-03-17',
        },
        actorId,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(
      await prisma.simulatedImmunization.count({
        where: { patientId: realId },
      }),
    ).toBe(0);
    expect(await events(realId)).toBe(0);
  });

  it('replays a keyed registration once and answers with the stored payload', async () => {
    const input = {
      patientId: simulatedId,
      vaccineCode: 'replay',
      dateAdministered: '2026-03-18',
    };
    const first = await repository.insert(input, actorId, `key-${run}`);
    const second = await repository.insert(input, actorId, `key-${run}`);

    expect(second).toEqual(first);
    expect(
      await prisma.simulatedImmunization.count({
        where: { patientId: simulatedId, vaccineCode: 'replay' },
      }),
    ).toBe(1);
  });

  it('leaves a record written without a payload as null', async () => {
    const id = randomUUID();
    await prisma.simulatedImmunization.create({
      data: {
        id,
        patientId: simulatedId,
        vaccineCode: 'legacy',
        dateAdministered: '2025-01-01',
      },
    });

    expect((await stored(id))?.payloadRNI).toBeNull();
  });
});
