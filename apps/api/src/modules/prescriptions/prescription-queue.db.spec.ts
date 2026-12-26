import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { EncounterStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { oneItemDispatches } from '../../testing/one-item-dispatch.fixture';
import type { PrescriptionState } from './prescription-state';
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

suite('the prescription queue against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  const otherId = randomUUID();
  const actorId = randomUUID();
  const medicationId = randomUUID();
  let prisma: PrismaService;
  let service: PrescriptionsService;
  let dispatches: ReturnType<typeof oneItemDispatches>;

  const encounter = (owner: string, status: EncounterStatus) =>
    prisma.encounter.create({
      data: {
        patientId: owner,
        professionalId: professionalIdOf(`rq-${run}`),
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
  const issue = async (quantity = 30) =>
    prescribe((await encounter(patientId, 'IN_PROGRESS')).id, quantity);
  const deliver = (
    { id, items }: Awaited<ReturnType<typeof issue>>,
    n: number,
  ) =>
    dispatches.deliver({
      prescriptionId: id,
      itemId: items[0].id,
      quantity: n,
    });
  const queue = async (query: Parameters<typeof service.queue>[0]) =>
    (await service.queue({ patientId, ...query })).items.map(({ id }) => id);

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `rq-${run}`);
    await prisma.$connect();
    service = new PrescriptionsService(prisma);
    dispatches = oneItemDispatches(prisma);
    await prisma.user.create({
      data: {
        id: actorId,
        username: `rq${run}`,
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
          rut: `rq-${run}-${suffix}`,
          firstName: 'Pre',
          lastName: 'Scription',
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
        },
      });
    await prisma.medication.create({
      data: {
        id: medicationId,
        code: `RQ-${run}`,
        name: 'Paracetamol 500 mg',
        activePrinciple: 'Paracetamol',
      },
    });
    await prisma.batch.create({
      data: {
        medicationId,
        lotNumber: `RQ-${run}`,
        expirationDate: new Date('2040-01-01'),
        stock: 100,
      },
    });
  });

  // Deliveries are append-only, so what this wrote stays in the database.
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  // The voucher printed from the dispatch names a foreigner by their document.
  it('answers the foreign document of whoever one is for, only when opened', async () => {
    const foreignerId = randomUUID();
    await prisma.patient.create({
      data: {
        id: foreignerId,
        identificationType: 'FOREIGN_NO_RUN',
        foreignDocumentNumber: `RQ${run}`,
        foreignDocumentCountry: 'PE',
        firstName: 'Pre',
        lastName: 'Foreigner',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    const { id } = await service.prescribe(
      foreignerId,
      {
        encounterId: (await encounter(foreignerId, 'IN_PROGRESS')).id,
        items: [{ medicationId, quantity: 1 }],
      },
      actorId,
    );

    expect((await service.get(id)).patient).toMatchObject({
      foreignDocumentNumber: `RQ${run}`,
      foreignDocumentCountry: 'PE',
    });
    const [queued] = (await service.queue({ patientId: foreignerId })).items;
    expect(queued.patient).not.toHaveProperty('foreignDocumentNumber');
  });

  it('numbers them, tells their state and finds them by it', async () => {
    const untouched = await issue(5);
    const partial = await issue(5);
    const done = await issue(5);
    const cancelled = await issue(5);
    const rejected = await issue(5);
    const closed = await issue(5);
    await deliver(partial, 2);
    await deliver(done, 5);
    await service.cancel(patientId, cancelled.id, actorId);
    await service.reject(patientId, rejected.id, 'Sin dosis', actorId);
    await service.close(patientId, closed.id, 'Se fue a otro centro', actorId);

    expect(partial.number).toBeGreaterThan(untouched.number);
    const expected: [string, PrescriptionState][] = [
      [untouched.id, 'TO_DISPATCH'],
      [partial.id, 'PARTIAL'],
      [done.id, 'DISPENSED'],
      [cancelled.id, 'CANCELLED'],
      [rejected.id, 'REJECTED'],
      [closed.id, 'CLOSED'],
    ];
    for (const [id, state] of expected) {
      expect(await queue({ state: [state] })).toEqual([id]);
      expect(await service.get(id)).toMatchObject({
        state,
        patient: { id: patientId, firstName: 'Pre' },
      });
    }
    expect(await queue({ state: ['TO_DISPATCH', 'PARTIAL'] })).toEqual([
      partial.id,
      untouched.id,
    ]);
    expect(await queue({ number: done.number })).toEqual([done.id]);
    expect(await queue({ medicationId })).toHaveLength(6);
    expect(await queue({ medicationId, state: ['PARTIAL'] })).toEqual([
      partial.id,
    ]);
    expect(await queue({ medicationId: randomUUID() })).toEqual([]);
    expect(await queue({ to: '2020-01-01' })).toEqual([]);
    expect((await service.queue({ patientId: otherId })).items).toEqual([]);
  });

  it('never lists or opens those of a real patient', async () => {
    const { id } = await issue(1);
    await prisma.patient.update({
      where: { id: patientId },
      data: { isSimulated: false },
    });
    try {
      expect(await queue({})).toEqual([]);
      await expect(service.get(id)).rejects.toThrow('Prescription not found');
    } finally {
      await prisma.patient.update({
        where: { id: patientId },
        data: { isSimulated: true },
      });
    }
  });

  it('frees the reservation when it ends and takes no more deliveries', async () => {
    const rejected = await issue(3);
    const closed = await issue(4);
    await deliver(closed, 1);
    const held = () =>
      prisma.prescriptionItem.aggregate({
        where: { prescriptionId: { in: [rejected.id, closed.id] } },
        _sum: { reservedQuantity: true },
      });
    expect((await held())._sum.reservedQuantity).toBe(6);

    await expect(
      service.reject(patientId, closed.id, 'Sin dosis', actorId),
    ).rejects.toMatchObject({
      response: { code: 'PRESCRIPTION_HAS_DELIVERIES' },
    });
    expect((await held())._sum.reservedQuantity).toBe(6);
    await service.reject(patientId, rejected.id, 'Sin dosis', actorId);
    expect(
      await service.close(
        patientId,
        closed.id,
        'Se fue a otro centro',
        actorId,
      ),
    ).toMatchObject({
      closureReason: 'Se fue a otro centro',
      closedById: actorId,
      items: [{ deliveredQuantity: 1, unreservedQuantity: 0 }],
    });

    expect((await held())._sum.reservedQuantity).toBe(0);
    for (const prescription of [rejected, closed])
      await expect(deliver(prescription, 1)).rejects.toMatchObject({
        response: { code: 'PRESCRIPTION_NOT_ISSUED' },
      });
  });

  it('lets only one of a delivery and a rejection at once through', async () => {
    for (let round = 0; round < 10; round += 1) {
      const prescription = await issue(1);
      const [delivery, rejection] = await Promise.allSettled([
        deliver(prescription, 1),
        service.reject(patientId, prescription.id, 'Sin dosis', actorId),
      ]);
      expect([delivery.status, rejection.status].sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
    }
  });

  it('takes no delivery once a close or a cancellation has answered', async () => {
    for (let round = 0; round < 20; round += 1) {
      const prescription = await issue(2);
      const end = () =>
        round % 2
          ? service.close(
              patientId,
              prescription.id,
              'Se fue a otro centro',
              actorId,
            )
          : service.cancel(patientId, prescription.id, actorId);
      // Both start orders, so each side wins some rounds.
      const delivery = round % 4 < 2 ? deliver(prescription, 1) : null;
      const [ended] = await Promise.allSettled([
        end(),
        delivery ?? deliver(prescription, 1),
      ]);
      if (ended.status !== 'fulfilled') throw ended.reason;
      const after = await service.get(prescription.id);
      expect(after.items[0].deliveredQuantity).toBe(
        ended.value.items[0].deliveredQuantity,
      );
      expect(after.items[0].reservedQuantity).toBe(0);
    }
  });

  it('holds in the database that who, when and why go with the end', async () => {
    const { id } = await issue(1);
    for (const data of [
      { status: 'CLOSED' as const },
      { closureReason: 'x' },
      { closedAt: new Date() },
      {
        status: 'REJECTED' as const,
        closedAt: new Date(),
        closedById: actorId,
        closureReason: ' ',
      },
    ])
      await expect(
        prisma.prescription.update({ where: { id }, data }),
      ).rejects.toThrow(/Prescription_closure/);
  });
});
