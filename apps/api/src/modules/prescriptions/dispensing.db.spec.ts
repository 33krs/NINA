import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { PrismaService } from '../../prisma/prisma.service';
import { LockedPharmacyDispensingService } from '../pharmacy/locked-pharmacy-dispensing.service';
import { PharmacyDispensingService } from '../pharmacy/pharmacy-dispensing.service';
import { PatientDispensingService } from './patient-dispensing.service';

const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' ? describe : describe.skip;

suite('dispensing to a patient against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  let prisma: PrismaService;
  let service: PatientDispensingService;
  let locked = false;
  let n = 0;

  const patient = async (data: object = {}) => {
    n += 1;
    return (
      await prisma.patient.create({
        data: {
          rut: `disp-${run}-${n}`,
          firstName: 'Dispensing',
          lastName: `Patient ${n}`,
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
          ...data,
        },
      })
    ).id;
  };
  const medication = async (stock: number) => {
    n += 1;
    const { id } = await prisma.medication.create({
      data: {
        code: `disp-${run}-${n}`,
        name: `Medication ${n}`,
        activePrinciple: 'Synthetic',
        batches: {
          create: {
            lotNumber: 'L',
            expirationDate: new Date('2099-01-01'),
            stock,
          },
        },
      },
    });
    return id;
  };
  const prescribed = async (
    quantity: number,
    stock: number,
    patientId?: string,
    reservedQuantity = 0,
  ) => {
    const owner = patientId ?? (await patient());
    const medicationId = await medication(stock);
    const prescription = await prisma.prescription.create({
      data: {
        patientId: owner,
        date: new Date(),
        status: 'ISSUED',
        items: { create: { medicationId, quantity, reservedQuantity } },
      },
      include: { items: true },
    });
    return {
      patientId: owner,
      medicationId,
      prescriptionId: prescription.id,
      itemId: prescription.items[0].id,
    };
  };
  type Target = Awaited<ReturnType<typeof prescribed>>;
  const deliver = (
    target: Target,
    quantity: number,
    eventId: string = randomUUID(),
  ) =>
    service.dispense(
      target.patientId,
      target.prescriptionId,
      target.itemId,
      { quantity, eventId },
      actorId,
    );
  const refusal = (status: number, code: string) => ({
    status,
    response: { code },
  });
  const stockOf = async (medicationId: string) =>
    (await prisma.batch.findFirstOrThrow({ where: { medicationId } })).stock;
  const deliveries = (prescriptionId: string) =>
    prisma.prescriptionDispensing.findMany({ where: { prescriptionId } });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: actorId,
        username: `disp${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    service = new PatientDispensingService(
      prisma,
      new LockedPharmacyDispensingService(
        new PharmacyDispensingService(prisma),
        {
          acquire: async () => !locked,
          release: async () => undefined,
        } as never,
      ),
      // Dispatching has its own spec.
      {} as never,
      {} as never,
    );
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('delivers in parts, records who delivered and closes the prescription', async () => {
    const target = await prescribed(10, 25);

    const partial = await deliver(target, 4);
    expect(partial.status).toBe('ISSUED');
    expect(partial.items[0]).toMatchObject({ deliveredQuantity: 4 });

    const complete = await deliver(target, 6);
    expect(complete.status).toBe('DISPENSED');
    expect(complete.items[0]).toMatchObject({ deliveredQuantity: 10 });
    expect(await stockOf(target.medicationId)).toBe(15);
    expect(
      (await deliveries(target.prescriptionId)).map((row) => row.dispensedById),
    ).toEqual([actorId, actorId]);
    expect(
      await prisma.prescriptionDispensedOutbox.count({
        where: { prescriptionId: target.prescriptionId },
      }),
    ).toBe(1);
  });

  it('answers a repeated delivery without delivering twice', async () => {
    const target = await prescribed(10, 25);
    const eventId = randomUUID();

    await deliver(target, 4, eventId);
    await deliver(target, 4, eventId);

    expect(await stockOf(target.medicationId)).toBe(21);
    for (const other of [5, 3])
      await expect(deliver(target, other, eventId)).rejects.toMatchObject(
        refusal(409, 'DISPENSING_EVENT_MISMATCH'),
      );
    expect(await stockOf(target.medicationId)).toBe(21);
  });

  it('refuses with a code and delivers nothing', async () => {
    const short = await prescribed(10, 3);
    const none = await prescribed(10, 0);
    const held = await prescribed(10, 5);
    await prisma.prescription.create({
      data: {
        patientId: held.patientId,
        date: new Date(),
        status: 'ISSUED',
        items: {
          create: {
            medicationId: held.medicationId,
            quantity: 5,
            reservedQuantity: 5,
          },
        },
      },
    });
    const cancelled = await prescribed(10, 20);
    await prisma.prescription.update({
      where: { id: cancelled.prescriptionId },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledById: actorId,
      },
    });
    const open = await prescribed(10, 20);
    const other = await patient();
    const real = await prescribed(
      10,
      20,
      await patient({ isSimulated: false }),
    );
    const passive = await prescribed(10, 20);
    await prisma.patient.update({
      where: { id: passive.patientId },
      data: { status: 'PASSIVE', statusChangedAt: new Date() },
    });

    const cases: [Target, number, number, string][] = [
      [short, 4, 409, 'INSUFFICIENT_STOCK'],
      [none, 1, 409, 'INSUFFICIENT_STOCK'],
      [held, 1, 409, 'STOCK_RESERVED'],
      [open, 11, 409, 'DISPENSING_EXCEEDS_PENDING'],
      [cancelled, 1, 409, 'PRESCRIPTION_NOT_ISSUED'],
      [
        { ...open, itemId: randomUUID() },
        1,
        404,
        'PRESCRIPTION_ITEM_NOT_FOUND',
      ],
      [{ ...open, patientId: other }, 1, 404, 'PRESCRIPTION_NOT_FOUND'],
      [{ ...open, patientId: randomUUID() }, 1, 404, 'PATIENT_NOT_FOUND'],
      [real, 1, 404, 'PATIENT_NOT_FOUND'],
      [passive, 1, 409, 'PATIENT_PASSIVE'],
    ];
    for (const [target, quantity, status, code] of cases) {
      await expect(deliver(target, quantity)).rejects.toMatchObject(
        refusal(status, code),
      );
      expect(await deliveries(target.prescriptionId)).toEqual([]);
    }

    locked = true;
    await expect(deliver(open, 1)).rejects.toMatchObject(
      refusal(409, 'DISPENSING_IN_PROGRESS'),
    );
    locked = false;
  });

  // The lock double always grants here, so only the database serializes.
  it('never over-delivers when deliveries of one item run together', async () => {
    const target = await prescribed(10, 25);

    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => deliver(target, 4)),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    for (const result of results)
      if (result.status === 'rejected')
        expect(result.reason).toMatchObject(
          refusal(409, 'DISPENSING_EXCEEDS_PENDING'),
        );
    expect(await stockOf(target.medicationId)).toBe(17);
  });

  it('never takes shared stock below zero from two prescriptions', async () => {
    const first = await prescribed(5, 7);
    const owner = await patient();
    const other = await prisma.prescription.create({
      data: {
        patientId: owner,
        date: new Date(),
        status: 'ISSUED',
        items: { create: { medicationId: first.medicationId, quantity: 5 } },
      },
      include: { items: true },
    });
    const second = {
      ...first,
      patientId: owner,
      prescriptionId: other.id,
      itemId: other.items[0].id,
    };

    const results = await Promise.allSettled([
      deliver(first, 5),
      deliver(second, 5),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: refusal(409, 'INSUFFICIENT_STOCK'),
    });
    expect(await stockOf(first.medicationId)).toBe(2);
  });

  it('answers a replay after the prescription or patient changed', async () => {
    const complete = await prescribed(4, 10);
    const cancelled = await prescribed(10, 10);
    const completeEvent = randomUUID();
    const cancelledEvent = randomUUID();
    await deliver(complete, 4, completeEvent);
    await deliver(cancelled, 3, cancelledEvent);
    await prisma.patient.update({
      where: { id: complete.patientId },
      data: { status: 'PASSIVE', statusChangedAt: new Date() },
    });
    await prisma.prescription.update({
      where: { id: cancelled.prescriptionId },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledById: actorId,
      },
    });

    await expect(deliver(complete, 4, completeEvent)).resolves.toMatchObject({
      status: 'DISPENSED',
    });
    await expect(deliver(cancelled, 3, cancelledEvent)).resolves.toMatchObject({
      status: 'CANCELLED',
    });
    expect(await stockOf(complete.medicationId)).toBe(6);
    expect(await stockOf(cancelled.medicationId)).toBe(7);
    await expect(
      deliver(await prescribed(10, 10), 3, cancelledEvent),
    ).rejects.toMatchObject(refusal(409, 'DISPENSING_EVENT_MISMATCH'));
  });

  it('refuses one event sent at once to two prescriptions', async () => {
    const targets = [await prescribed(5, 10), await prescribed(5, 10)];
    const eventId = randomUUID();

    const results = await Promise.allSettled(
      targets.map((target) => deliver(target, 2, eventId)),
    );

    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: refusal(409, 'DISPENSING_EVENT_MISMATCH'),
    });
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('answers a coded 503 when the stock stays locked too long', async () => {
    const target = await prescribed(5, 10);
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let held!: () => void;
    const holding = new Promise<void>((resolve) => (held = resolve));
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Batch" WHERE "medicationId" = ${target.medicationId} FOR UPDATE`;
        held();
        await released;
      },
      { timeout: 20000 },
    );
    await holding;
    void delay(5600).then(release);

    await expect(deliver(target, 2)).rejects.toMatchObject(
      refusal(503, 'DISPENSING_SERVICE_UNAVAILABLE'),
    );
    await holder;
    expect(await stockOf(target.medicationId)).toBe(10);
  }, 20000);

  it('takes the same event in upper case as the same delivery', async () => {
    const target = await prescribed(10, 10);
    const eventId = randomUUID();

    await deliver(target, 2, eventId);
    await deliver(target, 2, eventId.toUpperCase());

    expect(await stockOf(target.medicationId)).toBe(8);
  });

  it('replays an upper-case event id stored before ids were lower-cased', async () => {
    const target = await prescribed(10, 10);
    const eventId = randomUUID().toUpperCase();
    await new PharmacyDispensingService(prisma).dispenseItem({
      prescriptionId: target.prescriptionId,
      itemId: target.itemId,
      quantity: 2,
      eventId,
    });

    await deliver(target, 2, eventId);
    await deliver(target, 2, eventId.toLowerCase());

    expect(await stockOf(target.medicationId)).toBe(8);
    expect(await deliveries(target.prescriptionId)).toHaveLength(1);
  });
});
