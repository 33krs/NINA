import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { EncounterStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PrescriptionsService } from './prescriptions.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like health-controls.db.spec.ts: a private loopback database that
// already ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('prescriptions against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  const otherId = randomUUID();
  const actorId = randomUUID();
  const medicationId = randomUUID();
  let prisma: PrismaService;
  let service: PrescriptionsService;

  const encounter = (owner: string, status: EncounterStatus) =>
    prisma.encounter.create({
      data: {
        patientId: owner,
        professionalId: professionalIdOf(`rx-${run}`),
        date: new Date('2035-03-01T10:00:00Z'),
        status,
      },
    });
  const prescribe = (encounterId: string, quantity = 30) =>
    service.prescribe(
      patientId,
      { encounterId, items: [{ medicationId, quantity }] },
      actorId,
    );
  const count = () => prisma.prescription.count({ where: { patientId } });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `rx-${run}`);
    await prisma.$connect();
    service = new PrescriptionsService(prisma);
    await prisma.user.create({
      data: {
        id: actorId,
        username: `rx${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    for (const [id, suffix] of [
      [patientId, 'a'],
      [otherId, 'b'],
    ])
      await prisma.patient.create({
        data: {
          id,
          rut: `rx-${run}-${suffix}`,
          firstName: 'Pre',
          lastName: 'Scription',
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
        },
      });
    await prisma.medication.create({
      data: {
        id: medicationId,
        code: `RX-${run}`,
        name: 'Paracetamol 500 mg',
        activePrinciple: 'Paracetamol',
      },
    });
    await prisma.batch.create({
      data: {
        medicationId,
        lotNumber: `RX-${run}`,
        expirationDate: new Date('2040-01-01'),
        stock: 100,
      },
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    const owners = { patientId: { in: [patientId, otherId] } };
    await prisma.prescriptionItem.deleteMany({
      where: { prescription: owners },
    });
    await prisma.prescription.deleteMany({ where: owners });
    await prisma.encounter.deleteMany({ where: owners });
    await prisma.batch.deleteMany({ where: { medicationId } });
    await prisma.medication.delete({ where: { id: medicationId } });
    await prisma.patient.deleteMany({
      where: { id: { in: [patientId, otherId] } },
    });
    await prisma.user.delete({ where: { id: actorId } });
    await prisma.$disconnect();
  });

  it('stores the prescription and lists it, without touching the stock', async () => {
    const open = await encounter(patientId, EncounterStatus.IN_PROGRESS);

    const created = await prescribe(open.id);
    const page = await service.listForPatient(patientId);

    expect(created).toMatchObject({
      encounterId: open.id,
      recordedById: actorId,
      status: 'ISSUED',
      items: [{ medicationId, quantity: 30 }],
    });
    expect(page.items).toEqual([created]);
    const batch = await prisma.batch.findFirst({ where: { medicationId } });
    expect(batch?.stock).toBe(100);
  });

  it('stores nothing for a completed encounter or one of another patient', async () => {
    const done = await encounter(patientId, EncounterStatus.COMPLETED);
    const foreign = await encounter(otherId, EncounterStatus.IN_PROGRESS);
    const before = await count();

    await expect(prescribe(done.id)).rejects.toThrow(ConflictException);
    await expect(prescribe(foreign.id)).rejects.toThrow(NotFoundException);

    expect(await count()).toBe(before);
  });

  it('stores nothing for a passive patient and still lists what it had', async () => {
    const open = await encounter(patientId, EncounterStatus.IN_PROGRESS);
    const before = await count();
    await prisma.patient.update({
      where: { id: patientId },
      data: { status: 'PASSIVE', statusChangedAt: new Date() },
    });
    try {
      await expect(prescribe(open.id)).rejects.toThrow(ConflictException);
      expect(await count()).toBe(before);
      expect((await service.listForPatient(patientId)).items).toHaveLength(
        before,
      );
    } finally {
      await prisma.patient.update({
        where: { id: patientId },
        data: { status: 'ACTIVE', statusChangedAt: null },
      });
    }
  });

  it('lists the items by name and then from the lowest strength', async () => {
    const open = await encounter(patientId, EncounterStatus.IN_PROGRESS);
    const ids: string[] = [];
    for (const strength of ['500 mg', '10 mg', '5 mg'])
      ids.push(
        (
          await prisma.medication.create({
            data: {
              code: `RX-${run}-${strength}`,
              name: `Ordered ${run}`,
              strength,
              activePrinciple: 'Synthetic',
              batches: {
                create: {
                  lotNumber: `RX-${run}-${strength}`,
                  expirationDate: new Date('2040-01-01'),
                  stock: 10,
                },
              },
            },
          })
        ).id,
      );
    try {
      const created = await service.prescribe(
        patientId,
        {
          encounterId: open.id,
          items: ids.map((id) => ({ medicationId: id, quantity: 1 })),
        },
        actorId,
      );

      expect(created.items.map((item) => item.medication.strength)).toEqual([
        '5 mg',
        '10 mg',
        '500 mg',
      ]);
    } finally {
      const medication = { medicationId: { in: ids } };
      await prisma.prescriptionItem.deleteMany({ where: medication });
      await prisma.batch.deleteMany({ where: medication });
      await prisma.medication.deleteMany({ where: { id: { in: ids } } });
    }
  });
});
