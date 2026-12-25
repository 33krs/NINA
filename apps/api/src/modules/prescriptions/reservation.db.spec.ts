import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { oneItemDispatches } from '../../testing/one-item-dispatch.fixture';
import { PrismaService } from '../../prisma/prisma.service';
import { PrescriptionsService } from './prescriptions.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';

// Opt-in like prescriptions.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('stock reservations against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  const actorId = randomUUID();
  const medications: string[] = [];
  let encounterId: string;
  let prisma: PrismaService;
  let service: PrescriptionsService;
  let dispatches: ReturnType<typeof oneItemDispatches>;

  /** A medication of its own for each case, with one batch per entry. */
  const medication = async (
    ...batches: [stock: number, expires?: string][]
  ) => {
    const id = randomUUID();
    medications.push(id);
    await prisma.medication.create({
      data: {
        id,
        code: `RS-${run}-${medications.length}`,
        name: `Medication ${medications.length}`,
        activePrinciple: 'Test',
        batches: {
          create: batches.map(([stock, expires = '2040-01-01'], index) => ({
            lotNumber: `RS-${run}-${medications.length}-${index}`,
            expirationDate: new Date(expires),
            stock,
          })),
        },
      },
    });
    return id;
  };
  const prescribe = async (medicationId: string, quantity: number) => {
    const created = await service.prescribe(
      patientId,
      { encounterId, items: [{ medicationId, quantity }] },
      actorId,
    );
    return { ...created.items[0], id: created.id };
  };
  const dispense = (
    item: { id: string },
    prescriptionId: string,
    quantity: number,
  ) => dispatches.deliver({ prescriptionId, itemId: item.id, quantity });
  const itemOf = async (prescriptionId: string) => {
    const page = await service.listForPatient(patientId);
    return page.items.find(({ id }) => id === prescriptionId)!.items[0];
  };
  const itemId = async (prescriptionId: string) =>
    (await itemOf(prescriptionId)).id;
  const stockOf = async (medicationId: string) =>
    (
      await prisma.batch.aggregate({
        where: { medicationId },
        _sum: { stock: true },
      })
    )._sum.stock;

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `rs-${run}`);
    await prisma.$connect();
    service = new PrescriptionsService(prisma);
    dispatches = oneItemDispatches(prisma);
    await prisma.user.create({
      data: {
        id: actorId,
        username: `rs${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `rs-${run}`,
        firstName: 'Stock',
        lastName: 'Reservation',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId: professionalIdOf(`rs-${run}`),
          date: new Date('2035-03-01T10:00:00Z'),
          status: 'IN_PROGRESS',
        },
      })
    ).id;
  });

  // The dispensing ledger is append-only, so nothing is deleted: every run uses
  // its own ids in a disposable database.
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('frees what an expired prescription held, and delivers none of it', async () => {
    const id = await medication([10]);
    const first = await prescribe(id, 10);
    const item = { id: await itemId(first.id) };
    await prisma.prescription.update({
      where: { id: first.id },
      data: { validUntil: new Date('2000-01-01') },
    });

    expect(await prescribe(id, 10)).toMatchObject({ reservedQuantity: 10 });
    await expect(dispense(item, first.id, 1)).rejects.toMatchObject({
      response: { code: 'PRESCRIPTION_EXPIRED' },
    });
    await expect(
      service.cancel(patientId, first.id, actorId),
    ).rejects.toMatchObject({ response: { code: 'PRESCRIPTION_EXPIRED' } });
    expect(await itemOf(first.id)).toMatchObject({
      reservedQuantity: 0,
      unreservedQuantity: 0,
    });
    const queued = async (state: 'EXPIRED' | 'TO_DISPATCH') =>
      (await service.queue({ medicationId: id, state: [state] })).items.map(
        (prescription) => prescription.id,
      );
    expect(await queued('EXPIRED')).toEqual([first.id]);
    expect(await queued('TO_DISPATCH')).not.toContain(first.id);
    expect(await stockOf(id)).toBe(10);
  });

  it('keeps a type and a validity together', async () => {
    const id = await medication([1]);
    const created = await prescribe(id, 1);

    await expect(
      prisma.prescription.update({
        where: { id: created.id },
        data: { validUntil: null },
      }),
    ).rejects.toThrow('Prescription_validity_check');
  });

  it('reserves what is free and reports the rest, without moving stock', async () => {
    const id = await medication([60], [40]);

    expect(await prescribe(id, 30)).toMatchObject({
      reservedQuantity: 30,
      unreservedQuantity: 0,
    });
    const short = await prescribe(id, 100);
    expect(short).toMatchObject({
      reservedQuantity: 70,
      unreservedQuantity: 30,
    });
    expect(await prescribe(id, 5)).toMatchObject({
      reservedQuantity: 0,
      unreservedQuantity: 5,
    });
    expect(await itemOf(short.id)).toMatchObject({
      reservedQuantity: 70,
      unreservedQuantity: 30,
    });
    expect(await stockOf(id)).toBe(100);
  });

  it('does not count expired stock', async () => {
    const id = await medication([50, '2020-01-01'], [8]);

    expect(await prescribe(id, 20)).toMatchObject({ reservedQuantity: 8 });
  });

  it.each<[string, [stock: number, expires?: string][]]>([
    ['no batches', []],
    ['only empty batches', [[0]]],
    ['only expired stock', [[50, '2020-01-01']]],
  ])(
    'refuses a medication with %s and stores nothing',
    async (_label, batches) => {
      const depleted = await medication(...batches);
      const stocked = await medication([10]);
      const before = await prisma.prescription.count({ where: { patientId } });

      await expect(
        service.prescribe(
          patientId,
          {
            encounterId,
            items: [
              { medicationId: stocked, quantity: 1 },
              { medicationId: depleted, quantity: 1 },
            ],
          },
          actorId,
        ),
      ).rejects.toMatchObject({
        response: { code: 'MEDICATION_DEPLETED' },
        status: 409,
      });
      expect(await prisma.prescription.count({ where: { patientId } })).toBe(
        before,
      );
    },
  );

  it('lists as depleted exactly the medications without an unexpired unit', async () => {
    const none = await medication();
    const empty = await medication([0]);
    const expired = await medication([50, '2020-01-01'], [0]);
    const stocked = await medication([0], [3]);
    const allReserved = await medication([4]);
    await prescribe(allReserved, 4);

    const listed = (await service.depleted()).map(({ id }) => id);

    expect(listed).toEqual(expect.arrayContaining([none, empty, expired]));
    expect(listed).not.toContain(stocked);
    expect(listed).not.toContain(allReserved);
  });

  /** The calendar date in Santiago, `offset` days from today. */
  const santiagoDay = (offset: number) => {
    const today = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Santiago',
    }).format(new Date());
    const day = new Date(`${today}T00:00:00.000Z`);
    day.setUTCDate(day.getUTCDate() + offset);
    return day.toISOString().slice(0, 10);
  };

  it('agrees between the list and the refusal on the expiry date', async () => {
    const today = await medication([3, santiagoDay(0)]);
    const yesterday = await medication([3, santiagoDay(-1)]);

    const listed = (await service.depleted()).map(({ id }) => id);

    expect(listed).toContain(yesterday);
    expect(listed).not.toContain(today);
    await expect(prescribe(today, 1)).resolves.toBeDefined();
    await expect(prescribe(yesterday, 1)).rejects.toMatchObject({
      response: { code: 'MEDICATION_DEPLETED' },
    });
  });

  it('sees stock emptied while it waits for the batch lock', async () => {
    const id = await medication([4]);
    const before = await prisma.prescription.count({ where: { patientId } });
    let pending!: Promise<unknown>;

    await prisma.$transaction(async (tx) => {
      await tx.batch.updateMany({
        where: { medicationId: id },
        data: { stock: 0 },
      });
      pending = prescribe(id, 1).then(
        () => 'stored',
        (error: unknown) => error,
      );
      await sleep(400);
    });

    expect(await pending).toMatchObject({
      response: { code: 'MEDICATION_DEPLETED' },
    });
    expect(await prisma.prescription.count({ where: { patientId } })).toBe(
      before,
    );
  });

  it('never reserves a unit twice when prescribing at once', async () => {
    const id = await medication([100]);

    const items = await Promise.all(
      Array.from({ length: 5 }, () => prescribe(id, 30)),
    );

    const reserved = items.map((item) => item.reservedQuantity);
    expect(reserved.sort((a, b) => a - b)).toEqual([0, 10, 30, 30, 30]);
  });

  it('keeps reserved stock from another prescription', async () => {
    const id = await medication([10]);
    const holder = await prescribe(id, 8);
    const other = await prescribe(id, 10);
    expect(other.reservedQuantity).toBe(2);

    await expect(
      dispense({ id: await itemId(other.id) }, other.id, 3),
    ).rejects.toThrow(ConflictException);
    expect(await stockOf(id)).toBe(10);
    expect((await itemOf(other.id)).reservedQuantity).toBe(2);

    await dispense({ id: await itemId(other.id) }, other.id, 2);
    await dispense({ id: await itemId(holder.id) }, holder.id, 5);

    expect(await stockOf(id)).toBe(3);
    expect(await itemOf(holder.id)).toMatchObject({
      reservedQuantity: 3,
      unreservedQuantity: 0,
    });
    expect(await itemOf(other.id)).toMatchObject({
      reservedQuantity: 0,
      unreservedQuantity: 8,
    });

    await dispense({ id: await itemId(holder.id) }, holder.id, 3);
    expect(await itemOf(holder.id)).toMatchObject({
      reservedQuantity: 0,
      unreservedQuantity: 0,
    });
  });

  it('refuses with a conflict when the request also exceeds the stock', async () => {
    const id = await medication([10]);
    await prescribe(id, 8);
    const other = await prescribe(id, 20);

    await expect(
      dispense({ id: await itemId(other.id) }, other.id, 11),
    ).rejects.toThrow(ConflictException);
    expect(await stockOf(id)).toBe(10);
    expect((await itemOf(other.id)).reservedQuantity).toBe(2);
  });

  it('lets an item without reservation take free stock', async () => {
    const id = await medication([4]);
    await prescribe(id, 4);
    const early = await prescribe(id, 4);
    expect(early.reservedQuantity).toBe(0);
    await prisma.batch.updateMany({
      where: { medicationId: id },
      data: { stock: 10 },
    });

    await dispense({ id: await itemId(early.id) }, early.id, 4);

    expect(await stockOf(id)).toBe(6);
  });

  it('lets a holder take its own reservation when stock expired', async () => {
    const id = await medication([10, '2040-01-01'], [10, '2041-01-01']);
    const first = await prescribe(id, 10);
    const second = await prescribe(id, 10);
    await prisma.batch.updateMany({
      where: { medicationId: id, expirationDate: new Date('2040-01-01') },
      data: { expirationDate: new Date('2020-01-01') },
    });

    await dispense({ id: await itemId(first.id) }, first.id, 10);

    expect((await itemOf(first.id)).reservedQuantity).toBe(0);
    expect((await itemOf(second.id)).reservedQuantity).toBe(10);
  });

  const cancel = (prescriptionId: string, patient = patientId) =>
    service.cancel(patient, prescriptionId, actorId);

  it('frees the stock of a cancelled prescription and records who did it', async () => {
    const id = await medication([10]);
    const held = await prescribe(id, 8);
    await dispense({ id: await itemId(held.id) }, held.id, 3);

    const cancelled = await cancel(held.id);

    expect(cancelled).toMatchObject({
      status: 'CANCELLED',
      cancelledById: actorId,
      cancelledAt: expect.any(Date),
      items: [{ reservedQuantity: 0, unreservedQuantity: 0 }],
    });
    expect(await stockOf(id)).toBe(7);
    expect(await prescribe(id, 7)).toMatchObject({ reservedQuantity: 7 });
    await expect(
      dispense({ id: await itemId(held.id) }, held.id, 1),
    ).rejects.toThrow(ConflictException);
  });

  it('refuses to cancel what is not an issued prescription of the patient', async () => {
    const id = await medication([10]);
    const delivered = await prescribe(id, 1);
    await dispense({ id: await itemId(delivered.id) }, delivered.id, 1);
    const twice = await prescribe(id, 1);
    await cancel(twice.id);

    await expect(cancel(delivered.id)).rejects.toThrow(ConflictException);
    await expect(cancel(twice.id)).rejects.toThrow(ConflictException);
    await expect(cancel(randomUUID())).rejects.toThrow(NotFoundException);
    await expect(cancel(twice.id, randomUUID())).rejects.toThrow(
      NotFoundException,
    );
  });

  it('keeps the reservation of a passive patient', async () => {
    const id = await medication([10]);
    const held = await prescribe(id, 4);
    const status = (value: 'ACTIVE' | 'PASSIVE') =>
      prisma.patient.update({
        where: { id: patientId },
        data: {
          status: value,
          statusChangedAt: value === 'PASSIVE' ? new Date() : null,
        },
      });
    await status('PASSIVE');
    try {
      await expect(cancel(held.id)).rejects.toThrow(ConflictException);
      expect((await itemOf(held.id)).reservedQuantity).toBe(4);
    } finally {
      await status('ACTIVE');
    }
  });

  it('lets only one of a cancellation and a full delivery take effect', async () => {
    const id = await medication([10]);
    const held = await prescribe(id, 4);
    const item = { id: await itemId(held.id) };

    const outcomes = await Promise.allSettled([
      cancel(held.id),
      dispense(item, held.id, 4),
    ]);

    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    const status = (
      await prisma.prescription.findUniqueOrThrow({ where: { id: held.id } })
    ).status;
    expect(await stockOf(id)).toBe(status === 'CANCELLED' ? 10 : 6);
    expect((await itemOf(held.id)).reservedQuantity).toBe(0);
  });

  it('cancels once when asked twice at once', async () => {
    const id = await medication([10]);
    const held = await prescribe(id, 4);

    const outcomes = await Promise.allSettled([
      cancel(held.id),
      cancel(held.id),
    ]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
  });

  it('still answers the replay of a delivery made before cancelling', async () => {
    const id = await medication([10]);
    const held = await prescribe(id, 4);
    const request = await dispatches.request({
      prescriptionId: held.id,
      itemId: await itemId(held.id),
      quantity: 2,
    });
    await dispatches.send(request);
    await cancel(held.id);

    await expect(dispatches.send(request)).resolves.toBeUndefined();
    expect(await stockOf(id)).toBe(8);
    expect((await itemOf(held.id)).reservedQuantity).toBe(0);
  });

  it('lists the depleted medications despite a batch with a malformed date', async () => {
    const malformed = await medication([5]);
    await prisma.batch.updateMany({
      where: { medicationId: malformed },
      data: { expirationDate: new Date('2099-01-01T10:00:00Z') },
    });

    const listed = (await service.depleted()).map(({ id }) => id);

    expect(listed).toContain(malformed);
    // The batch must not stay for other readers of the whole catalog.
    await prisma.batch.updateMany({
      where: { medicationId: malformed },
      data: { expirationDate: new Date('2099-01-01') },
    });
  });

  it('counts only the well-dated batches of a medication as depleted stock', async () => {
    const id = await medication([5], [5]);
    const [first] = await prisma.batch.findMany({
      where: { medicationId: id },
    });
    const setDate = (expirationDate: Date) =>
      prisma.batch.update({
        where: { id: first.id },
        data: { expirationDate },
      });
    await setDate(new Date('1969-06-01T10:00:00Z'));
    try {
      const listed = (await service.depleted()).map((entry) => entry.id);
      expect(listed).not.toContain(id);
    } finally {
      await setDate(new Date('2099-01-01'));
    }
  });
});
