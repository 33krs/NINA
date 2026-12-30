import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from '@jest/globals';
import { CalendarBlockType, PrescriptionType } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { addDays, chileDay } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import { seedProfessional } from '../../testing/professional.fixture';
import { DispatchReversalService } from '../pharmacy/dispatch-reversal.service';
import { PharmacyDispatchService } from '../pharmacy/pharmacy-dispatch.service';
import { storedDay } from '../pharmacy/prescription-validity';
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

/** 1 every 12 hours for 6 months: 360 units, 60 a delivery. */
const posology = {
  dose: 1,
  every: 12,
  everyUnit: 'HOUR' as const,
  duration: 6,
  durationUnit: 'MONTH' as const,
};

const daysAhead = (days: number) =>
  addDays(storedDay(chileDay(new Date())), days);

suite('periodic delivery against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  let prisma: PrismaService;
  let prescriptions: PrescriptionsService;
  let service: PatientDispensingService;
  let patientId: string;
  let encounterId: string;
  let n = 0;

  /** A prescription of one item, with a medication and a lot of its own. */
  const prescribed = async ({
    type = 'CHRONIC' as PrescriptionType,
    stock = 1000,
    amount = posology as object,
  } = {}) => {
    const code = `per-${run}-${(n += 1)}`;
    const medication = await prisma.medication.create({
      data: {
        code,
        name: code,
        activePrinciple: 'Synthetic',
        batches: {
          create: {
            lotNumber: code,
            expirationDate: new Date('2099-01-01'),
            stock,
            warehouseId: CENTRAL,
          },
        },
      },
      include: { batches: true },
    });
    const written = await prescriptions.prescribe(
      patientId,
      {
        encounterId,
        type,
        items: [{ medicationId: medication.id, posology: amount as never }],
      },
      actorId,
    );
    return {
      id: written.id,
      itemId: written.items[0].id,
      batchId: medication.batches[0].id,
      written,
    };
  };
  type Target = Awaited<ReturnType<typeof prescribed>>;

  const body = (
    target: Target,
    units: number,
    over: Partial<DispatchDto> & { reason?: 'OUT_OF_STOCK' } = {},
  ): DispatchDto => {
    const { reason, ...rest } = over;
    return {
      eventId: randomUUID(),
      warehouseId: CENTRAL,
      items: [
        {
          itemId: target.itemId,
          lots: units ? [{ batchId: target.batchId, quantity: units }] : [],
          ...(reason ? { reason } : {}),
        },
      ],
      ...rest,
    };
  };
  const send = (target: Target, dto: DispatchDto) =>
    service.dispatch(patientId, target.id, dto, actorId);
  const dispatch = (...args: Parameters<typeof body>) =>
    send(args[0], body(...args));
  const read = async (target: Target) => {
    const { items, ...rest } = await prescriptions.get(target.id);
    return { ...rest, item: items[0] };
  };
  const stored = (target: Target) =>
    prisma.prescriptionItem.findUniqueOrThrow({
      where: { id: target.itemId },
    });
  /** As if the next date were `days` from today. */
  const moveNextDate = (target: Target, days: number) =>
    prisma.prescription.update({
      where: { id: target.id },
      data: { nextDispatchDate: storedDay(daysAhead(days)) },
    });
  const refusal = (code: string) => ({ response: { code } });

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: actorId,
        username: `per${run}`,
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
    patientId = (
      await prisma.patient.create({
        data: {
          rut: `per-${run}`,
          firstName: 'Per',
          lastName: 'Iodic',
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
        },
      })
    ).id;
    encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId: await seedProfessional(prisma, `per-${run}`),
          date: new Date(),
          status: 'IN_PROGRESS',
        },
      })
    ).id;
  });
  // The calendar is shared by every suite that uses this database.
  afterEach(() =>
    prisma.calendarBlock.deleteMany({ where: { blockedById: actorId } }),
  );
  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('reserves only the first delivery of a split prescription', async () => {
    const target = await prescribed();

    const { nextDispatchDate, item } = await read(target);

    expect(nextDispatchDate).toBeNull();
    expect(item).toMatchObject({
      quantity: 360,
      reservedQuantity: 60,
      unreservedQuantity: 0,
      deliveryQuantity: 60,
      dueQuantity: 60,
    });
  });

  it.each([
    ['a standard prescription', { type: 'MORBIDITY' as const }, 360],
    [
      'an item without a length of time',
      { amount: { dose: 1, duration: 90, durationUnit: 'TIMES' } },
      90,
    ],
  ])('delivers %s whole', async (_label, given, total) => {
    const target = await prescribed(given);

    const { item } = await read(target);

    expect(item).toMatchObject({
      quantity: total,
      reservedQuantity: total,
      deliveryQuantity: null,
      dueQuantity: total,
    });
  });

  it('sets the next date and reserves the following delivery', async () => {
    const target = await prescribed();

    await dispatch(target, 60);

    const { state, nextDispatchDate, item } = await read(target);
    expect(state).toBe('PARTIAL');
    expect(nextDispatchDate).toBe(daysAhead(30));
    expect(item).toMatchObject({
      deliveredQuantity: 60,
      reservedQuantity: 60,
      unreservedQuantity: 0,
      dueQuantity: 0,
    });
  });

  it('refuses more than a delivery, and anything before the next date', async () => {
    const target = await prescribed();

    await expect(dispatch(target, 61)).rejects.toMatchObject(
      refusal('DISPENSING_EXCEEDS_PENDING'),
    );
    await dispatch(target, 60);
    await expect(dispatch(target, 1)).rejects.toMatchObject(
      refusal('DISPENSING_NOT_DUE'),
    );
    expect((await read(target)).item.deliveredQuantity).toBe(60);
  });

  it('delivers what was left short without starting a delivery', async () => {
    const target = await prescribed();

    await dispatch(target, 40, { reason: 'OUT_OF_STOCK' });
    expect((await read(target)).item).toMatchObject({
      dueQuantity: 20,
      reservedQuantity: 80,
    });
    await moveNextDate(target, 10);
    await dispatch(target, 20);

    const { nextDispatchDate, item } = await read(target);
    expect(nextDispatchDate).toBe(daysAhead(10));
    expect(item).toMatchObject({
      deliveredQuantity: 60,
      reservedQuantity: 60,
      dueQuantity: 0,
    });
  });

  it('starts one delivery however late, plus what is owed', async () => {
    const target = await prescribed();
    await dispatch(target, 40, { reason: 'OUT_OF_STOCK' });
    await moveNextDate(target, -65);

    expect((await read(target)).item).toMatchObject({
      dueQuantity: 80,
      unreservedQuantity: 0,
    });
    await dispatch(target, 80);

    const { nextDispatchDate, item } = await read(target);
    expect(nextDispatchDate).toBe(daysAhead(30));
    expect(item).toMatchObject({ deliveredQuantity: 120, dueQuantity: 0 });
    expect((await stored(target)).releasedQuantity).toBe(120);
  });

  it('takes the next date pharmacy chooses, and tells it from a repeat', async () => {
    const target = await prescribed();
    const dto = body(target, 60, { nextDispatchDate: daysAhead(40) });

    await send(target, dto);
    await send(target, dto);
    await expect(
      send(target, { ...dto, nextDispatchDate: daysAhead(41) }),
    ).rejects.toMatchObject(refusal('DISPENSING_EVENT_MISMATCH'));

    const { nextDispatchDate, item } = await read(target);
    expect(nextDispatchDate).toBe(daysAhead(40));
    expect(item.deliveredQuantity).toBe(60);
  });

  const block = (days: number, type: CalendarBlockType, removed = false) =>
    prisma.calendarBlock.create({
      data: {
        day: storedDay(daysAhead(days)),
        type,
        reason: 'Feriado',
        blockedById: actorId,
        ...(removed ? { removedById: actorId, removedAt: new Date() } : {}),
      },
    });

  it('offers and sets the day before those the pharmacy is closed', async () => {
    await block(30, 'PHARMACY');
    await block(29, 'GENERAL');
    const target = await prescribed();

    const { nextDispatch } = await prescriptions.dispatchOptions(target.id);
    expect(nextDispatch).toMatchObject({
      date: daysAhead(28),
      closed: [
        { day: daysAhead(29), reason: 'Feriado' },
        { day: daysAhead(30), reason: 'Feriado' },
      ],
    });
    await dispatch(target, 60);

    expect((await read(target)).nextDispatchDate).toBe(daysAhead(28));
  });

  it('is not moved by an agenda block nor by one removed', async () => {
    await block(30, 'AGENDA');
    await block(30, 'GENERAL', true);
    const target = await prescribed();

    const { nextDispatch } = await prescriptions.dispatchOptions(target.id);
    expect(nextDispatch).toMatchObject({ date: daysAhead(30), closed: [] });
    await dispatch(target, 60);

    expect((await read(target)).nextDispatchDate).toBe(daysAhead(30));
  });

  it('keeps a closed day that pharmacy chooses', async () => {
    await block(40, 'GENERAL');
    const target = await prescribed();

    await dispatch(target, 60, { nextDispatchDate: daysAhead(40) });

    expect((await read(target)).nextDispatchDate).toBe(daysAhead(40));
  });

  it.each([
    ['today', 'CHRONIC' as const, 0],
    ['past the validity', 'CHRONIC' as const, 181],
    ['of a prescription delivered at once', 'MORBIDITY' as const, 10],
  ])('refuses a next date %s', async (_label, type, days) => {
    const target = await prescribed({ type });
    const units = type === 'CHRONIC' ? 60 : 360;

    await expect(
      dispatch(target, units, { nextDispatchDate: daysAhead(days) }),
    ).rejects.toMatchObject({ status: 400 });

    expect((await read(target)).item.deliveredQuantity).toBe(0);
  });

  it('ends dispensed after the last delivery, holding nothing', async () => {
    const target = await prescribed({
      amount: { ...posology, duration: 45, durationUnit: 'DAY' },
    });
    await dispatch(target, 60);
    await moveNextDate(target, 0);

    await dispatch(target, 30);

    const { state, nextDispatchDate, item } = await read(target);
    expect(state).toBe('DISPENSED');
    expect(nextDispatchDate).toBeNull();
    expect(item).toMatchObject({ reservedQuantity: 0, dueQuantity: 0 });
  });

  it('offers and takes no next date from the last delivery on', async () => {
    const target = await prescribed({
      amount: { ...posology, duration: 45, durationUnit: 'DAY' },
    });
    const offered = async () =>
      (await prescriptions.dispatchOptions(target.id)).nextDispatch;
    const chosen = { nextDispatchDate: daysAhead(10) };

    await dispatch(target, 60);
    expect(await offered()).not.toBeNull();
    await moveNextDate(target, 0);

    // The delivery due now is the last one.
    expect(await offered()).toBeNull();
    await expect(dispatch(target, 30, chosen)).rejects.toMatchObject({
      status: 400,
    });

    // What it leaves short is owed, with no date of its own.
    await dispatch(target, 20, { reason: 'OUT_OF_STOCK' });
    expect(await offered()).toBeNull();
    await expect(dispatch(target, 10, chosen)).rejects.toMatchObject({
      status: 400,
    });
    await dispatch(target, 10);
    expect((await read(target)).state).toBe('DISPENSED');
  });

  it('releases a due delivery once when two dispatches race for it', async () => {
    const target = await prescribed();
    await dispatch(target, 60);
    await moveNextDate(target, 0);

    const results = await Promise.allSettled([
      dispatch(target, 60),
      dispatch(target, 60),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(
      results.find((result) => result.status === 'rejected'),
    ).toMatchObject({ reason: refusal('DISPENSING_NOT_DUE') });
    expect(await stored(target)).toMatchObject({
      releasedQuantity: 120,
      reservedQuantity: 60,
    });
    expect((await read(target)).item.deliveredQuantity).toBe(120);
  });

  it('reserves the following delivery only from free stock', async () => {
    const target = await prescribed({ stock: 100 });

    await dispatch(target, 60);

    expect((await read(target)).item).toMatchObject({
      reservedQuantity: 40,
      unreservedQuantity: 20,
    });
  });

  it('holds in the database that only a timed item is split', async () => {
    const timed = await prescribed();
    const times = await prescribed({
      amount: { dose: 1, duration: 3, durationUnit: 'TIMES' },
    });

    for (const [target, releasedQuantity] of [
      [timed, 361],
      [timed, 0],
      [times, 1],
    ] as const)
      await expect(
        prisma.prescriptionItem.update({
          where: { id: target.itemId },
          data: { releasedQuantity },
        }),
      ).rejects.toThrow(/PrescriptionItem_releasedQuantity_check/);
  });

  const undo = (target: Target, dto: DispatchDto) =>
    service.reverse(patientId, {
      prescriptionId: target.id,
      dispensingId: dto.eventId,
      reason: 'Error',
      reversedById: actorId,
    });

  it('gives back the first delivery whole when it is undone', async () => {
    const target = await prescribed();
    const dto = body(target, 60);
    await send(target, dto);

    await undo(target, dto);

    const { state, nextDispatchDate, item } = await read(target);
    expect(state).toBe('TO_DISPATCH');
    expect(nextDispatchDate).toBeNull();
    expect(item).toMatchObject({
      deliveredQuantity: 0,
      dueQuantity: 60,
      reservedQuantity: 60,
      unreservedQuantity: 0,
    });
    await dispatch(target, 60);
    expect(await read(target)).toMatchObject({
      nextDispatchDate: daysAhead(30),
      item: { deliveredQuantity: 60, reservedQuantity: 60, dueQuantity: 0 },
    });
  });

  it('gives back the period a dispatch started when it is undone', async () => {
    const target = await prescribed();
    await dispatch(target, 60);
    await moveNextDate(target, -1);
    const dto = body(target, 60);
    await send(target, dto);

    await undo(target, dto);

    const { nextDispatchDate, item } = await read(target);
    expect(nextDispatchDate).toBe(daysAhead(-1));
    expect((await stored(target)).releasedQuantity).toBe(60);
    expect(item).toMatchObject({
      deliveredQuantity: 60,
      dueQuantity: 60,
      reservedQuantity: 60,
    });
    await dispatch(target, 60);
    expect(await read(target)).toMatchObject({
      nextDispatchDate: daysAhead(30),
      item: { deliveredQuantity: 120, reservedQuantity: 60, dueQuantity: 0 },
    });
  });

  it('takes back the next date pharmacy chose with an undone dispatch', async () => {
    const target = await prescribed();
    await dispatch(target, 40, { reason: 'OUT_OF_STOCK' });
    const dto = body(target, 20, { nextDispatchDate: daysAhead(45) });
    await send(target, dto);

    await undo(target, dto);

    const { nextDispatchDate, item } = await read(target);
    expect(nextDispatchDate).toBe(daysAhead(30));
    expect(item).toMatchObject({
      deliveredQuantity: 40,
      dueQuantity: 20,
      reservedQuantity: 80,
    });
  });

  it('lets go of what was held for a period it gives back', async () => {
    const medications = await Promise.all(
      ['a', 'b'].map((letter) => {
        const code = `per-${run}-${(n += 1)}${letter}`;
        return prisma.medication.create({
          data: {
            code,
            name: code,
            activePrinciple: 'Synthetic',
            batches: {
              create: {
                lotNumber: code,
                expirationDate: new Date('2099-01-01'),
                stock: 1000,
                warehouseId: CENTRAL,
              },
            },
          },
          include: { batches: true },
        });
      }),
    );
    const written = await prescriptions.prescribe(
      patientId,
      {
        encounterId,
        type: 'CHRONIC',
        items: medications.map(({ id }) => ({
          medicationId: id,
          posology,
        })),
      },
      actorId,
    );
    const items = medications.map(({ code, batches }) => ({
      itemId: written.items.find((item) => item.medication.code === code)!.id,
      batchId: batches[0].id,
    }));
    const give = (
      first: number,
      second: number,
      short = false,
    ): DispatchDto => ({
      eventId: randomUUID(),
      warehouseId: CENTRAL,
      items: [first, second].map((units, index) => ({
        itemId: items[index].itemId,
        lots: units ? [{ batchId: items[index].batchId, quantity: units }] : [],
        ...(short ? { reason: 'OUT_OF_STOCK' as const } : {}),
      })),
    });
    const target = { id: written.id } as Target;
    await send(target, give(60, 60));
    await moveNextDate(target, 0);
    // One item short and the other with nothing: both hold more for it.
    const dto = give(40, 0, true);
    await send(target, dto);

    await undo(target, dto);

    for (const { itemId } of items)
      expect(
        await prisma.prescriptionItem.findUniqueOrThrow({
          where: { id: itemId },
        }),
      ).toMatchObject({ releasedQuantity: 60, reservedQuantity: 60 });
  });

  it('leaves the periods as they are on a dispatch that kept none', async () => {
    const target = await prescribed();
    const id = randomUUID();
    // As one recorded before what a dispatch found was kept.
    await prisma.prescriptionDispensing.create({
      data: {
        id,
        prescriptionId: target.id,
        dispensedById: actorId,
        warehouseId: CENTRAL,
        allocations: {
          create: {
            prescriptionItemId: target.itemId,
            batchId: target.batchId,
            quantity: 60,
          },
        },
      },
    });
    await prisma.batch.update({
      where: { id: target.batchId },
      data: { stock: { decrement: 60 } },
    });
    await moveNextDate(target, 30);

    await undo(target, { eventId: id } as DispatchDto);

    const { nextDispatchDate, item } = await read(target);
    expect(nextDispatchDate).toBe(daysAhead(30));
    expect((await stored(target)).releasedQuantity).toBe(60);
    expect(item).toMatchObject({ dueQuantity: 60, reservedQuantity: 120 });
  });
});
