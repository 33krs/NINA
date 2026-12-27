import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import type { ShortageReason } from '../pharmacy/dispatch-plan';
import { DispatchReversalService } from '../pharmacy/dispatch-reversal.service';
import { MAX_BATCH_STOCK } from '../pharmacy/lots';
import { PharmacyDispatchService } from '../pharmacy/pharmacy-dispatch.service';
import type { DispatchDto } from './dispatch.dto';
import { PatientDispensingService } from './patient-dispensing.service';
import { PrescriptionsService } from './prescriptions.service';

const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  new URL(url).hostname === '127.0.0.1'
    ? describe
    : describe.skip;

/** The warehouse every database starts with. It dispenses. */
const CENTRAL = '00000000-0000-4000-8000-000000000001';

suite('dispatching a whole prescription against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  const warehouses: string[] = [];
  let prisma: PrismaService;
  let prescriptions: PrescriptionsService;
  let service: PatientDispensingService;
  let n = 0;

  const patient = async () =>
    (
      await prisma.patient.create({
        data: {
          rut: `dsp-${run}-${(n += 1)}`,
          firstName: 'Dis',
          lastName: 'Patch',
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
        },
      })
    ).id;

  const warehouse = async (storageOnly = false, isActive = true) => {
    const { id } = await prisma.warehouse.create({
      data: {
        code: `DSP-${run}-${(n += 1)}`,
        name: `Dispatch ${n}`,
        storageOnly,
        isActive,
      },
    });
    warehouses.push(id);
    return id;
  };

  interface Line {
    quantity: number;
    reserved?: number;
    /** `[stock, expiry, warehouse]` of each batch. */
    batches: [number, string?, string?][];
  }

  /** An issued prescription with a medication of its own per line. */
  const prescribed = async (...lines: Line[]) => {
    const patientId = await patient();
    const items: {
      medicationId: string;
      quantity: number;
      reservedQuantity: number;
      batches: string[];
    }[] = [];
    for (const { quantity, reserved = quantity, batches } of lines) {
      const code = `dsp-${run}-${(n += 1)}`;
      const medication = await prisma.medication.create({
        data: {
          code,
          name: code,
          activePrinciple: 'Synthetic',
          batches: {
            create: batches.map(
              ([stock, expires = '2099-01-01', warehouseId = CENTRAL], i) => ({
                lotNumber: `${code}-${i}`,
                expirationDate: new Date(expires),
                stock,
                warehouseId,
              }),
            ),
          },
        },
        include: { batches: { orderBy: { lotNumber: 'asc' } } },
      });
      items.push({
        medicationId: medication.id,
        quantity,
        reservedQuantity: reserved,
        batches: medication.batches.map((batch) => batch.id),
      });
    }
    const prescription = await prisma.prescription.create({
      data: {
        patientId,
        date: new Date(),
        status: 'ISSUED',
        items: {
          create: items.map(({ medicationId, quantity, reservedQuantity }) => ({
            medicationId,
            quantity,
            reservedQuantity,
          })),
        },
      },
      include: { items: true },
    });
    return {
      patientId,
      id: prescription.id,
      items: items.map((item) => ({
        ...item,
        id: prescription.items.find(
          (stored) => stored.medicationId === item.medicationId,
        )!.id,
      })),
    };
  };
  type Target = Awaited<ReturnType<typeof prescribed>>;

  /** Item `index` of the prescription, taking `[batch, units]` of its lots. */
  const take = (
    target: Target,
    index: number,
    lots: [number, number][],
    reason?: ShortageReason,
  ) => ({
    itemId: target.items[index].id,
    lots: lots.map(([batch, quantity]) => ({
      batchId: target.items[index].batches[batch],
      quantity,
    })),
    ...(reason ? { reason } : {}),
  });
  const dispatch = (
    target: Target,
    items: DispatchDto['items'],
    over: Partial<DispatchDto> = {},
  ) =>
    service.dispatch(
      target.patientId,
      target.id,
      { eventId: randomUUID(), warehouseId: CENTRAL, items, ...over },
      actorId,
    );
  const refusal = (code: string) => ({ response: { code } });
  const stocks = async (target: Target, index: number) => {
    const rows = await prisma.batch.findMany({
      where: { medicationId: target.items[index].medicationId },
      orderBy: { lotNumber: 'asc' },
    });
    return rows.map((row) => row.stock);
  };
  const reserved = async (target: Target) => {
    const rows = await prisma.prescriptionItem.findMany({
      where: { prescriptionId: target.id },
    });
    return target.items.map(
      (item) => rows.find((row) => row.id === item.id)!.reservedQuantity,
    );
  };
  const dispensings = (target: Target) =>
    prisma.prescriptionDispensing.count({
      where: { prescriptionId: target.id },
    });
  const events = (target: Target) =>
    prisma.prescriptionDispensedOutbox.count({
      where: { prescriptionId: target.id },
    });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: actorId,
        username: `dsp${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    const locks = {
      withPrescriptionLock: <T>(_id: string, work: () => Promise<T>) => work(),
    } as never;
    prescriptions = new PrescriptionsService(prisma);
    service = new PatientDispensingService(
      prisma,
      new PharmacyDispatchService(prisma, locks),
      prescriptions,
      new DispatchReversalService(prisma, locks),
    );
  });

  // Deliveries are append-only, so what this wrote stays in the database.
  afterAll(async () => {
    await prisma?.warehouse.updateMany({
      where: { id: { in: warehouses } },
      data: { isActive: false },
    });
    await prisma?.$disconnect();
  });

  it('delivers the chosen lots of every item and records who receives it', async () => {
    const target = await prescribed(
      {
        quantity: 6,
        batches: [
          [4, '2090-01-01'],
          [10, '2099-01-01'],
        ],
      },
      { quantity: 3, batches: [[10]] },
    );
    const eventId = randomUUID();
    const recipient = { rut: '1-9', name: 'Ana', relationship: 'Madre' };

    const result = await dispatch(
      target,
      [
        take(target, 0, [
          [1, 5],
          [0, 1],
        ]),
        take(target, 1, [[0, 3]]),
      ],
      {
        eventId,
        recipient,
        homeDelivery: { responsible: 'Luis', at: '2099-01-02T10:00:00-03:00' },
      },
    );

    expect(result.state).toBe('DISPENSED');
    expect(await stocks(target, 0)).toEqual([3, 5]);
    expect(await stocks(target, 1)).toEqual([7]);
    expect(await reserved(target)).toEqual([0, 0]);
    expect(await events(target)).toBe(1);
    expect(result.dispatches).toEqual([
      {
        id: eventId,
        dispensedAt: expect.any(Date),
        dispensedBy: { id: actorId, username: `dsp${run}` },
        warehouse: expect.objectContaining({ id: CENTRAL }),
        recipient,
        homeDelivery: {
          responsible: 'Luis',
          at: new Date('2099-01-02T13:00:00Z'),
        },
        lines: expect.arrayContaining([
          expect.objectContaining({
            itemId: target.items[0].id,
            batchId: target.items[0].batches[1],
            lotNumber: expect.stringContaining('-1'),
            expirationDate: new Date('2099-01-01'),
            quantity: 5,
          }),
        ]),
        shortages: [],
        pickedUpByPatient: null,
        nextDispatchDate: null,
        reversal: null,
      },
    ]);
    expect(result.dispatches[0].lines).toHaveLength(3);
  });

  it('leaves the rest pending with its reason, to be delivered later', async () => {
    const target = await prescribed(
      { quantity: 6, batches: [[10]] },
      { quantity: 3, batches: [[10]] },
    );

    const first = await dispatch(target, [
      take(target, 0, [[0, 2]], 'PATIENT_HAS_TREATMENT'),
      take(target, 1, [], 'OUT_OF_STOCK'),
    ]);

    expect(first.state).toBe('PARTIAL');
    expect(await reserved(target)).toEqual([4, 3]);
    expect(await events(target)).toBe(0);
    expect(first.dispatches[0]).toMatchObject({
      recipient: null,
      homeDelivery: null,
      shortages: expect.arrayContaining([
        { itemId: target.items[0].id, reason: 'PATIENT_HAS_TREATMENT' },
        { itemId: target.items[1].id, reason: 'OUT_OF_STOCK' },
      ]),
    });

    const second = await dispatch(target, [
      take(target, 0, [[0, 4]]),
      take(target, 1, [[0, 3]]),
    ]);

    expect(second.state).toBe('DISPENSED');
    expect(second.dispatches).toHaveLength(2);
    expect(await events(target)).toBe(1);
    expect(await stocks(target, 0)).toEqual([4]);
  });

  it('counts what was delivered before dispatches, and lists it', async () => {
    const target = await prescribed(
      { quantity: 6, batches: [[10]] },
      { quantity: 3, batches: [[10]] },
    );
    // Stored as a delivery of one item was: no warehouse and no reasons.
    const single = randomUUID();
    const [{ id: itemId, batches }] = target.items;
    await prisma.prescriptionDispensing.create({
      data: {
        id: single,
        prescriptionId: target.id,
        dispensedById: actorId,
        allocations: {
          create: {
            prescriptionItemId: itemId,
            batchId: batches[0],
            quantity: 4,
          },
        },
      },
    });
    await prisma.batch.update({
      where: { id: batches[0] },
      data: { stock: { decrement: 4 } },
    });
    await prisma.prescriptionItem.update({
      where: { id: itemId },
      data: { reservedQuantity: 2 },
    });

    await expect(
      dispatch(target, [take(target, 0, [[0, 3]]), take(target, 1, [[0, 3]])]),
    ).rejects.toMatchObject(refusal('DISPENSING_EXCEEDS_PENDING'));
    const result = await dispatch(target, [
      take(target, 0, [[0, 2]]),
      take(target, 1, [[0, 3]]),
    ]);

    expect(result.state).toBe('DISPENSED');
    expect(result.dispatches).toEqual([
      expect.objectContaining({
        id: single,
        warehouse: null,
        recipient: null,
        homeDelivery: null,
        shortages: [],
        lines: [expect.objectContaining({ quantity: 4 })],
      }),
      expect.objectContaining({
        warehouse: expect.objectContaining({ id: CENTRAL }),
      }),
    ]);
    expect(await stocks(target, 0)).toEqual([4]);
    expect(await reserved(target)).toEqual([0, 0]);
    expect(await events(target)).toBe(1);
  });

  it('answers the same dispatch sent again without delivering twice', async () => {
    const target = await prescribed(
      { quantity: 4, batches: [[10]] },
      { quantity: 2, batches: [[10]] },
    );
    const eventId = randomUUID();
    const items = [
      take(target, 0, [[0, 2]], 'PATIENT_REFUSES'),
      take(target, 1, [[0, 2]]),
    ];

    await Promise.all([
      dispatch(target, items, { eventId }),
      dispatch(target, [...items].reverse(), { eventId }),
    ]);
    await dispatch(target, items, { eventId });

    expect(await dispensings(target)).toBe(1);
    expect(await stocks(target, 0)).toEqual([8]);
    const warehouseId = await warehouse();
    for (const other of [
      () => dispatch(target, [items[0]], { eventId }),
      () =>
        dispatch(
          target,
          [take(target, 0, [[0, 2]], 'OUT_OF_STOCK'), items[1]],
          { eventId },
        ),
      () =>
        dispatch(target, items, {
          eventId,
          recipient: { rut: '1-9', name: 'Ana', relationship: 'Madre' },
        }),
      () => dispatch(target, items, { eventId, warehouseId }),
    ])
      await expect(other()).rejects.toMatchObject(
        refusal('DISPENSING_EVENT_MISMATCH'),
      );
    const elsewhere = await prescribed({ quantity: 1, batches: [[5]] });
    await expect(
      dispatch(elsewhere, [take(elsewhere, 0, [[0, 1]])], { eventId }),
    ).rejects.toMatchObject(refusal('DISPENSING_EVENT_MISMATCH'));
    expect(await stocks(elsewhere, 0)).toEqual([5]);
  });

  it('tells a repeat from the same lots for someone else or at another time', async () => {
    const target = await prescribed({ quantity: 2, batches: [[5]] });
    const items = [take(target, 0, [[0, 1]], 'OUT_OF_STOCK')];
    const recipient = { rut: '1-9', name: 'Ana', relationship: 'Madre' };
    const homeDelivery = {
      responsible: 'Luis',
      at: '2099-01-02T10:00:00-03:00',
    };
    const sent = { eventId: randomUUID(), recipient, homeDelivery };
    await dispatch(target, items, sent);

    // The same instant written with another offset is the same delivery.
    await dispatch(target, items, {
      ...sent,
      homeDelivery: { ...homeDelivery, at: '2099-01-02T13:00:00Z' },
    });
    for (const over of [
      { recipient: { ...recipient, rut: '2-7' } },
      { recipient: { ...recipient, name: 'Eva' } },
      { recipient: { ...recipient, relationship: 'Tía' } },
      { homeDelivery: { ...homeDelivery, responsible: 'Paz' } },
      { homeDelivery: { ...homeDelivery, at: '2099-01-02T11:00:00-03:00' } },
    ])
      await expect(
        dispatch(target, items, { ...sent, ...over }),
      ).rejects.toMatchObject(refusal('DISPENSING_EVENT_MISMATCH'));
    expect(await dispensings(target)).toBe(1);
  });

  it('writes nothing unless every item can be delivered', async () => {
    const storage = await warehouse(true);
    const closed = await warehouse(false, false);
    const annex = await warehouse();
    const target = await prescribed(
      { quantity: 2, batches: [[10]] },
      {
        quantity: 2,
        batches: [
          [10, '2099-01-01', annex],
          [10, '2020-01-01'],
          [1],
          [10, '2099-01-01', storage],
        ],
      },
    );
    const good = take(target, 0, [[0, 2]]);
    const cases: [number, string, string?][] = [
      [0, 'LOT_NOT_AVAILABLE'],
      [1, 'LOT_NOT_AVAILABLE'],
      [2, 'INSUFFICIENT_STOCK'],
      [3, 'LOT_NOT_AVAILABLE'],
      [3, 'WAREHOUSE_NOT_DISPENSING', storage],
      [2, 'WAREHOUSE_NOT_DISPENSING', closed],
      [2, 'WAREHOUSE_NOT_FOUND', randomUUID()],
    ];

    for (const [batch, code, warehouseId = CENTRAL] of cases)
      await expect(
        dispatch(target, [good, take(target, 1, [[batch, 2]])], {
          warehouseId,
        }),
      ).rejects.toMatchObject(refusal(code));

    expect(await dispensings(target)).toBe(0);
    expect(await stocks(target, 0)).toEqual([10]);
    expect(await reserved(target)).toEqual([2, 2]);
  });

  it('does not take what is reserved for another prescription', async () => {
    const holder = await prescribed({ quantity: 8, batches: [[10]] });
    const [{ medicationId, batches }] = holder.items;
    const patientId = await patient();
    const late = await prisma.prescription.create({
      data: {
        patientId,
        date: new Date(),
        status: 'ISSUED',
        items: { create: { medicationId, quantity: 5 } },
      },
      include: { items: true },
    });
    const ask = (quantity: number) =>
      service.dispatch(
        patientId,
        late.id,
        {
          eventId: randomUUID(),
          warehouseId: CENTRAL,
          items: [
            {
              itemId: late.items[0].id,
              lots: [{ batchId: batches[0], quantity }],
              ...(quantity < 5 ? { reason: 'OUT_OF_STOCK' } : {}),
            },
          ],
        },
        actorId,
      );

    await expect(ask(3)).rejects.toMatchObject(refusal('STOCK_RESERVED'));
    expect((await ask(2)).state).toBe('PARTIAL');
    expect(await stocks(holder, 0)).toEqual([8]);
  });

  it('refuses a passive patient and an ended prescription, but answers a repeat', async () => {
    const target = await prescribed({ quantity: 4, batches: [[10]] });
    const eventId = randomUUID();
    const part = [take(target, 0, [[0, 1]], 'OUT_OF_STOCK')];
    await dispatch(target, part, { eventId });
    await prisma.patient.update({
      where: { id: target.patientId },
      data: { status: 'PASSIVE', statusChangedAt: new Date() },
    });

    await dispatch(target, part, { eventId });
    await expect(dispatch(target, part)).rejects.toMatchObject(
      refusal('PATIENT_PASSIVE'),
    );

    await prisma.patient.update({
      where: { id: target.patientId },
      data: { status: 'ACTIVE' },
    });
    await prescriptions.close(
      target.patientId,
      target.id,
      'La persona se trasladó',
      actorId,
    );
    await expect(dispatch(target, part)).rejects.toMatchObject(
      refusal('PRESCRIPTION_NOT_ISSUED'),
    );
    expect(await stocks(target, 0)).toEqual([9]);
  });

  it('gives the last units to only one of two dispatches at once', async () => {
    for (let round = 0; round < 10; round += 1) {
      const first = await prescribed({
        quantity: 3,
        reserved: 0,
        batches: [[3]],
      });
      const [{ medicationId, batches }] = first.items;
      const patientId = await patient();
      const second = await prisma.prescription.create({
        data: {
          patientId,
          date: new Date(),
          status: 'ISSUED',
          items: { create: { medicationId, quantity: 3 } },
        },
        include: { items: true },
      });

      const results = await Promise.allSettled([
        dispatch(first, [take(first, 0, [[0, 3]])]),
        service.dispatch(
          patientId,
          second.id,
          {
            eventId: randomUUID(),
            warehouseId: CENTRAL,
            items: [
              {
                itemId: second.items[0].id,
                lots: [{ batchId: batches[0], quantity: 3 }],
              },
            ],
          },
          actorId,
        ),
      ]);

      expect(results.map((result) => result.status).sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(
        results.find((result) => result.status === 'rejected'),
      ).toMatchObject({ reason: { status: 409 } });
      expect(await stocks(first, 0)).toEqual([0]);
    }
  });

  it('refuses what a simulated patient does not hold, writing nothing', async () => {
    const target = await prescribed({ quantity: 2, batches: [[1]] });
    const some = [take(target, 0, [[0, 1]], 'OUT_OF_STOCK')];

    await expect(
      dispatch(target, [take(target, 0, [[0, 2]])]),
    ).rejects.toMatchObject(refusal('INSUFFICIENT_STOCK'));
    await expect(
      dispatch(target, [...some, { itemId: randomUUID(), lots: [] }]),
    ).rejects.toMatchObject(refusal('PRESCRIPTION_ITEM_NOT_FOUND'));
    await expect(
      dispatch({ ...target, patientId: await patient() }, some),
    ).rejects.toMatchObject(refusal('PRESCRIPTION_NOT_FOUND'));
    await expect(
      dispatch({ ...target, patientId: randomUUID() }, some),
    ).rejects.toMatchObject(refusal('PATIENT_NOT_FOUND'));
    await prisma.patient.update({
      where: { id: target.patientId },
      data: { isSimulated: false },
    });
    await expect(dispatch(target, some)).rejects.toMatchObject(
      refusal('PATIENT_NOT_FOUND'),
    );

    expect(await dispensings(target)).toBe(0);
    expect(await stocks(target, 0)).toEqual([1]);
  });

  // The lock never refuses here, so only the database serializes.
  it('never delivers more than is pending when dispatches run together', async () => {
    const target = await prescribed({ quantity: 10, batches: [[25]] });

    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        dispatch(target, [take(target, 0, [[0, 4]], 'PATIENT_REFUSES')]),
      ),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    for (const result of results)
      if (result.status === 'rejected')
        expect(result.reason).toMatchObject(
          refusal('DISPENSING_EXCEEDS_PENDING'),
        );
    expect(await stocks(target, 0)).toEqual([17]);
  });

  it('refuses one event sent at once to two prescriptions', async () => {
    const targets = [
      await prescribed({ quantity: 2, batches: [[10]] }),
      await prescribed({ quantity: 2, batches: [[10]] }),
    ];
    const eventId = randomUUID();

    const results = await Promise.allSettled(
      targets.map((target) =>
        dispatch(target, [take(target, 0, [[0, 2]])], { eventId }),
      ),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { status: 409, ...refusal('DISPENSING_EVENT_MISMATCH') },
    });
  });

  it('answers a coded 503 when the stock stays locked too long', async () => {
    const target = await prescribed({ quantity: 2, batches: [[10]] });
    const [{ medicationId }] = target.items;
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    let held!: () => void;
    const holding = new Promise<void>((resolve) => (held = resolve));
    const holder = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Batch" WHERE "medicationId" = ${medicationId} FOR UPDATE`;
        held();
        await released;
      },
      { timeout: 20000 },
    );
    await holding;
    void delay(5600).then(release);

    await expect(
      dispatch(target, [take(target, 0, [[0, 2]])]),
    ).rejects.toMatchObject({
      status: 503,
      ...refusal('DISPENSING_SERVICE_UNAVAILABLE'),
    });
    await holder;
    expect(await stocks(target, 0)).toEqual([10]);
  }, 20000);

  it('delivers nothing after a close that answered', async () => {
    for (let round = 0; round < 10; round += 1) {
      const target = await prescribed({ quantity: 2, batches: [[5]] });
      const close = () =>
        prescriptions.close(
          target.patientId,
          target.id,
          'La persona se trasladó',
          actorId,
        );
      const send = () => dispatch(target, [take(target, 0, [[0, 2]])]);
      const [closed, sent] = await Promise.allSettled(
        round % 2 ? [close(), send()] : [send(), close()].reverse(),
      );

      expect([closed.status, sent.status].sort()).toEqual([
        'fulfilled',
        'rejected',
      ]);
      expect(
        [closed, sent].find((result) => result.status === 'rejected'),
      ).toMatchObject({ reason: refusal('PRESCRIPTION_NOT_ISSUED') });
      expect(await reserved(target)).toEqual([0]);
    }
  });

  it('offers the lots of the warehouses that dispense, first to expire first', async () => {
    const storage = await warehouse(true);
    const annex = await warehouse();
    const target = await prescribed({
      quantity: 6,
      reserved: 2,
      batches: [
        [4, '2099-01-01'],
        [3, '2090-01-01', annex],
        [9, '2020-01-01'],
        [0],
        [9, '2099-01-01', storage],
      ],
    });
    const [{ id, medicationId, batches }] = target.items;

    const options = await prescriptions.dispatchOptions(target.id);

    const offered = options.warehouses.map((row) => row.id);
    expect(offered).toEqual(expect.arrayContaining([CENTRAL, annex]));
    expect(offered).not.toContain(storage);
    expect(options.items).toEqual([
      {
        itemId: id,
        pendingQuantity: 6,
        dueQuantity: 6,
        // A dispatch takes from one warehouse: neither covers the 6 alone.
        deliverableByWarehouse: expect.any(Array),
        lots: [
          expect.objectContaining({
            batchId: batches[1],
            warehouseId: annex,
            stock: 3,
          }),
          expect.objectContaining({
            batchId: batches[0],
            warehouseId: CENTRAL,
            stock: 4,
          }),
        ],
      },
    ]);

    const byWarehouse = options.items[0].deliverableByWarehouse;
    expect(byWarehouse).toHaveLength(2);
    expect(byWarehouse).toEqual(
      expect.arrayContaining([
        { warehouseId: annex, quantity: 3 },
        { warehouseId: CENTRAL, quantity: 4 },
      ]),
    );

    await prisma.prescription.create({
      data: {
        patientId: await patient(),
        date: new Date(),
        status: 'ISSUED',
        items: {
          create: { medicationId, quantity: 4, reservedQuantity: 4 },
        },
      },
    });
    // 5 unexpired where it dispenses, 4 of them held by the other one.
    await prisma.batch.update({
      where: { id: batches[0] },
      data: { stock: 2 },
    });
    expect(
      (await prescriptions.dispatchOptions(target.id)).items[0]
        .deliverableByWarehouse,
    ).toEqual(
      expect.arrayContaining([
        { warehouseId: annex, quantity: 2 },
        { warehouseId: CENTRAL, quantity: 2 },
      ]),
    );
  });

  it('never offers more than is pending', async () => {
    const target = await prescribed({ quantity: 2, batches: [[10]] });

    const [item] = (await prescriptions.dispatchOptions(target.id)).items;

    expect(item.deliverableByWarehouse).toEqual([
      { warehouseId: CENTRAL, quantity: 2 },
    ]);
  });

  it('holds in the database that receivers are whole and reasons stay', async () => {
    const target = await prescribed({ quantity: 2, batches: [[5]] });
    for (const data of [
      { recipientName: 'Ana' },
      { homeDeliveryBy: 'Luis' },
      { recipientRut: ' ', recipientName: 'A', recipientRelationship: 'B' },
    ])
      await expect(
        prisma.prescriptionDispensing.create({
          data: { id: randomUUID(), prescriptionId: target.id, ...data },
        }),
      ).rejects.toThrow(/PrescriptionDispensing_(recipient|home_delivery)/);
    await dispatch(target, [take(target, 0, [[0, 1]], 'OUT_OF_STOCK')]);

    await expect(
      prisma.prescriptionDispensingShortage.deleteMany({
        where: { prescriptionItemId: target.items[0].id },
      }),
    ).rejects.toThrow(/append-only/);
  });

  it('records that the patient took it, and tells it from not saying who', async () => {
    const target = await prescribed({ quantity: 2, batches: [[5]] });
    const eventId = randomUUID();
    const items = [take(target, 0, [[0, 2]])];

    const taken = await dispatch(target, items, {
      eventId,
      pickedUpByPatient: true,
    });

    expect(taken.dispatches[0]).toMatchObject({
      pickedUpByPatient: true,
      recipient: null,
      homeDelivery: null,
    });
    await dispatch(target, items, { eventId, pickedUpByPatient: true });
    await expect(dispatch(target, items, { eventId })).rejects.toMatchObject(
      refusal('DISPENSING_EVENT_MISMATCH'),
    );
    for (const data of [
      { pickedUpByPatient: false },
      {
        pickedUpByPatient: true,
        homeDeliveryBy: 'Luis',
        homeDeliveryAt: new Date(),
      },
    ])
      await expect(
        prisma.prescriptionDispensing.create({
          data: { id: randomUUID(), prescriptionId: target.id, ...data },
        }),
      ).rejects.toThrow(/PrescriptionDispensing_picked_up_check/);
  });

  describe('undoing a dispatch', () => {
    const undo = (target: Target, dispensingId: string, reason = 'Error') =>
      service.reverse(target.patientId, {
        prescriptionId: target.id,
        dispensingId,
        reason,
        reversedById: actorId,
      });
    /** A dispatch, answering its id. */
    const sent = async (
      target: Target,
      items: DispatchDto['items'],
      over: Partial<DispatchDto> = {},
    ) => {
      const eventId = randomUUID();
      await dispatch(target, items, { ...over, eventId });
      return eventId;
    };

    it('gives the units back to their lots, holds them and opens the prescription', async () => {
      const target = await prescribed(
        {
          quantity: 6,
          batches: [
            [4, '2090-01-01'],
            [10, '2099-01-01'],
          ],
        },
        { quantity: 3, batches: [[10]] },
      );
      const id = await sent(target, [
        take(target, 0, [
          [0, 4],
          [1, 2],
        ]),
        take(target, 1, [[0, 3]]),
      ]);

      const result = await undo(target, id, 'Se entregó a otra persona');

      expect(result.state).toBe('TO_DISPATCH');
      expect(await stocks(target, 0)).toEqual([4, 10]);
      expect(await stocks(target, 1)).toEqual([10]);
      expect(await reserved(target)).toEqual([6, 3]);
      expect(result.items.map((item) => item.deliveredQuantity)).toEqual([
        0, 0,
      ]);
      // Its event had not left.
      expect(await events(target)).toBe(0);
      expect(result.dispatches).toEqual([
        expect.objectContaining({
          id,
          lines: expect.arrayContaining([
            expect.objectContaining({ quantity: 4 }),
          ]),
          reversal: {
            reason: 'Se entregó a otra persona',
            createdAt: expect.any(Date),
            reversedBy: { id: actorId, username: `dsp${run}` },
          },
        }),
      ]);
      // And it can be delivered again, or rejected.
      const again = await dispatch(target, [
        take(target, 0, [[1, 6]]),
        take(target, 1, [[0, 3]]),
      ]);
      expect(again.state).toBe('DISPENSED');
      expect(await stocks(target, 0)).toEqual([4, 4]);
      expect(await events(target)).toBe(1);
    });

    it('undoes only the latest, one after the other', async () => {
      const target = await prescribed({ quantity: 5, batches: [[9]] });
      const first = await sent(target, [
        take(target, 0, [[0, 2]], 'PATIENT_REFUSES'),
      ]);
      const second = await sent(target, [take(target, 0, [[0, 3]])]);

      await expect(undo(target, first)).rejects.toMatchObject(
        refusal('DISPENSING_NOT_LATEST'),
      );
      const half = await undo(target, second);

      expect(half.state).toBe('PARTIAL');
      expect(half.items[0]).toMatchObject({
        deliveredQuantity: 2,
        reservedQuantity: 3,
      });
      expect((await undo(target, first)).state).toBe('TO_DISPATCH');
      expect(await stocks(target, 0)).toEqual([9]);
      expect(await reserved(target)).toEqual([5]);
      // With nothing delivered that stands, it can be rejected.
      await prescriptions.reject(target.patientId, target.id, 'No', actorId);
      await expect(undo(target, first)).rejects.toMatchObject(
        refusal('DISPENSING_ALREADY_REVERSED'),
      );
      expect(await stocks(target, 0)).toEqual([9]);
    });

    it('gives the stock back once when asked twice at the same time', async () => {
      for (let round = 0; round < 10; round += 1) {
        const target = await prescribed({ quantity: 4, batches: [[4]] });
        const id = await sent(target, [take(target, 0, [[0, 4]])]);

        const results = await Promise.allSettled([
          undo(target, id),
          undo(target, id),
        ]);

        expect(results.map(({ status }) => status).sort()).toEqual([
          'fulfilled',
          'rejected',
        ]);
        expect(
          results.find(({ status }) => status === 'rejected'),
        ).toMatchObject({ reason: refusal('DISPENSING_ALREADY_REVERSED') });
        expect(await stocks(target, 0)).toEqual([4]);
        expect(await reserved(target)).toEqual([4]);
      }
    });

    it('never undoes what a dispatch made at the same time came after', async () => {
      for (let round = 0; round < 10; round += 1) {
        const target = await prescribed({ quantity: 4, batches: [[4]] });
        const id = await sent(target, [
          take(target, 0, [[0, 1]], 'PATIENT_REFUSES'),
        ]);

        const [undone, next] = await Promise.allSettled([
          undo(target, id),
          dispatch(target, [take(target, 0, [[0, 3]])]),
        ]);

        // One of the two goes first, and the other sees what it left.
        const [stock] = await stocks(target, 0);
        const [held] = await reserved(target);
        const { items } = await prescriptions.get(target.id);
        expect(stock + items[0].deliveredQuantity).toBe(4);
        expect(held).toBe(4 - items[0].deliveredQuantity);
        expect([undone.status, next.status]).toContain('fulfilled');
      }
    });

    it('holds again only what others left free', async () => {
      const target = await prescribed({ quantity: 4, batches: [[4]] });
      const [{ medicationId, batches }] = target.items;
      const id = await sent(target, [take(target, 0, [[0, 4]])]);
      // The lot expired meanwhile: its units come back, but nobody can hold them.
      await prisma.batch.update({
        where: { id: batches[0] },
        data: { expirationDate: new Date('2020-01-01') },
      });
      await prisma.batch.create({
        data: {
          medicationId,
          lotNumber: 'OTHER',
          expirationDate: new Date('2099-01-01'),
          stock: 1,
          warehouseId: CENTRAL,
        },
      });

      const result = await undo(target, id);

      expect((await stocks(target, 0)).sort()).toEqual([1, 4]);
      expect(result.items[0]).toMatchObject({
        reservedQuantity: 1,
        unreservedQuantity: 3,
      });
    });

    it('is refused for a passive patient, an ended prescription and what is not of it', async () => {
      const target = await prescribed({ quantity: 4, batches: [[9]] });
      const other = await prescribed({ quantity: 1, batches: [[1]] });
      const id = await sent(target, [
        take(target, 0, [[0, 1]], 'PATIENT_REFUSES'),
      ]);

      await expect(undo(other, id)).rejects.toMatchObject(
        refusal('DISPENSING_NOT_FOUND'),
      );
      await expect(
        undo({ ...target, patientId: other.patientId }, id),
      ).rejects.toMatchObject(refusal('PRESCRIPTION_NOT_FOUND'));
      const status = (value: 'ACTIVE' | 'PASSIVE') =>
        prisma.patient.update({
          where: { id: target.patientId },
          data:
            value === 'PASSIVE'
              ? { status: 'PASSIVE', statusChangedAt: new Date() }
              : { status: value },
        });
      await status('PASSIVE');
      await expect(undo(target, id)).rejects.toMatchObject(
        refusal('PATIENT_PASSIVE'),
      );
      await status('ACTIVE');
      await prescriptions.close(
        target.patientId,
        target.id,
        'La persona se trasladó',
        actorId,
      );
      await expect(undo(target, id)).rejects.toMatchObject(
        refusal('PRESCRIPTION_NOT_ISSUED'),
      );
      expect(await stocks(target, 0)).toEqual([8]);
    });

    it('undoes one of an expired prescription, which holds nothing', async () => {
      const target = await prescribed({ quantity: 4, batches: [[9]] });
      const id = await sent(target, [take(target, 0, [[0, 4]])]);
      await prisma.prescription.update({
        where: { id: target.id },
        data: {
          date: new Date('2019-12-01'),
          type: 'MORBIDITY',
          validUntil: new Date('2020-01-01'),
        },
      });

      expect((await undo(target, id)).state).toBe('EXPIRED');
      expect(await stocks(target, 0)).toEqual([9]);
      expect(await reserved(target)).toEqual([0]);
    });

    it('changes nothing when a lot cannot take its units back', async () => {
      const target = await prescribed({
        quantity: 6,
        batches: [
          [4, '2090-01-01'],
          [10, '2099-01-01'],
        ],
      });
      const id = await sent(target, [
        take(target, 0, [
          [0, 4],
          [1, 2],
        ]),
      ]);
      // Replenished meanwhile to the most a lot holds.
      await prisma.batch.update({
        where: { id: target.items[0].batches[1] },
        data: { stock: MAX_BATCH_STOCK - 1 },
      });

      await expect(undo(target, id)).rejects.toMatchObject(
        refusal('DISPENSING_STOCK_LIMIT'),
      );

      // Not the lot that could take its own, nor the event deleted before it.
      expect(await stocks(target, 0)).toEqual([0, MAX_BATCH_STOCK - 1]);
      expect(await reserved(target)).toEqual([0]);
      expect(await events(target)).toBe(1);
      expect(
        await prisma.prescriptionDispensingReversal.count({
          where: { dispensingId: id },
        }),
      ).toBe(0);
      expect(
        await prisma.prescription.findUniqueOrThrow({
          where: { id: target.id },
          select: { status: true },
        }),
      ).toEqual({ status: 'DISPENSED' });
    });

    it('keeps the event that already left', async () => {
      const target = await prescribed({ quantity: 1, batches: [[1]] });
      const id = await sent(target, [take(target, 0, [[0, 1]])]);
      await prisma.prescriptionDispensedOutbox.update({
        where: { id },
        data: { publishedAt: new Date() },
      });

      await undo(target, id);

      expect(await events(target)).toBe(1);
    });

    it('waits for a publication in progress without holding the stock', async () => {
      const target = await prescribed({ quantity: 1, batches: [[2]] });
      const [{ medicationId }] = target.items;
      const id = await sent(target, [take(target, 0, [[0, 1]])]);
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let held!: () => void;
      const holding = new Promise<void>((resolve) => (held = resolve));
      // The publisher holds the event while the broker answers.
      const publisher = prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "PrescriptionDispensedOutbox" WHERE "id" = ${id} FOR UPDATE`;
          held();
          await released;
        },
        { timeout: 20000 },
      );
      await holding;
      const undone = undo(target, id);
      await delay(500);

      // Another writer of this medication goes on meanwhile.
      const other = prisma.$queryRaw`SELECT 1 FROM "Batch" WHERE "medicationId" = ${medicationId} FOR UPDATE NOWAIT`;
      try {
        await expect(other).resolves.toHaveLength(1);
      } finally {
        release();
        await publisher;
        await undone;
      }
      expect(await events(target)).toBe(0);
    });

    it('is never changed nor removed, and always has a reason', async () => {
      const target = await prescribed({ quantity: 1, batches: [[1]] });
      const id = await sent(target, [take(target, 0, [[0, 1]])]);
      await expect(
        prisma.prescriptionDispensingReversal.create({
          data: { dispensingId: id, reason: ' ', reversedById: actorId },
        }),
      ).rejects.toThrow(/PrescriptionDispensingReversal_reason_check/);
      await undo(target, id);

      const where = { dispensingId: id };
      await expect(
        prisma.prescriptionDispensingReversal.delete({ where }),
      ).rejects.toThrow(/append-only/);
      await expect(
        prisma.prescriptionDispensingReversal.update({
          where,
          data: { reason: 'Otro' },
        }),
      ).rejects.toThrow(/append-only/);
    });

    it('is found again by its state in the queue', async () => {
      const target = await prescribed({ quantity: 4, batches: [[9]] });
      const id = await sent(target, [
        take(target, 0, [[0, 1]], 'PATIENT_REFUSES'),
      ]);
      const listed = async (state: 'PARTIAL' | 'TO_DISPATCH') =>
        (
          await prescriptions.queue({
            patientId: target.patientId,
            state: [state],
          })
        ).items.length;
      expect(await listed('PARTIAL')).toBe(1);

      await undo(target, id);

      expect(await listed('PARTIAL')).toBe(0);
      expect(await listed('TO_DISPATCH')).toBe(1);
    });
  });
});
