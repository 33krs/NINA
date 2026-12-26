import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { URL } from 'node:url';
import { addDays, chileDay } from '../../common/calendar-day';
import { PrismaService } from '../../prisma/prisma.service';
import { seedProfessional } from '../../testing/professional.fixture';
import { storedDay } from '../pharmacy/prescription-validity';
import { InstitutionalCalendarService } from './institutional-calendar.service';

const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  new URL(url).hostname === '127.0.0.1'
    ? describe
    : describe.skip;

const ahead = (days: number) => addDays(storedDay(chileDay(new Date())), days);

suite('institutional calendar against a real database', () => {
  let actorId: string;
  let prisma: PrismaService;
  let calendar: InstitutionalCalendarService;

  const refusal = (status: number, code: string) => ({
    status,
    response: { code },
  });
  const block = (day: string, type: 'GENERAL' | 'AGENDA' = 'GENERAL') =>
    calendar.block({ day, type, reason: 'Feriado' }, actorId);

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    actorId = await seedProfessional(prisma, randomUUID());
    calendar = new InstitutionalCalendarService(prisma);
  });

  // The calendar is shared by every suite that uses this database.
  afterEach(() =>
    prisma.calendarBlock.deleteMany({ where: { blockedById: actorId } }),
  );

  afterAll(() => prisma?.$disconnect());

  it('blocks today and later days, telling who and why', async () => {
    const today = await block(ahead(0), 'AGENDA');
    await block(ahead(400));
    expect(today).toMatchObject({
      day: ahead(0),
      type: 'AGENDA',
      reason: 'Feriado',
      blockedBy: { id: actorId },
    });
    const { blocks } = await calendar.read({ from: ahead(0), to: ahead(1) });
    expect(blocks).toEqual([today]);
  });

  it('refuses a past day', async () => {
    await expect(block(ahead(-1))).rejects.toMatchObject({
      status: 400,
      response: { details: [{ field: 'day' }] },
    });
  });

  it('keeps one block a day, also when two race for it', async () => {
    const results = await Promise.allSettled([
      block(ahead(3)),
      block(ahead(3), 'AGENDA'),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    await expect(block(ahead(3))).rejects.toMatchObject(
      refusal(409, 'CALENDAR_DAY_BLOCKED'),
    );
  });

  it('unblocks once, keeps the record and lets the day be blocked again', async () => {
    const { id } = await block(ahead(5));
    await calendar.unblock(id, actorId);
    await expect(calendar.unblock(id, actorId)).rejects.toMatchObject(
      refusal(404, 'CALENDAR_BLOCK_NOT_FOUND'),
    );
    expect(
      await prisma.calendarBlock.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({
      removedById: actorId,
      removedAt: expect.any(Date),
    });
    const range = { from: ahead(5), to: ahead(5) };
    expect((await calendar.read(range)).blocks).toEqual([]);
    await block(ahead(5));
    expect((await calendar.read(range)).blocks).toHaveLength(1);
  });

  it('refuses to unblock a past day', async () => {
    const { id } = await prisma.calendarBlock.create({
      data: {
        day: storedDay(ahead(-1)),
        type: 'GENERAL',
        reason: 'Feriado',
        blockedById: actorId,
      },
    });
    await expect(calendar.unblock(id, actorId)).rejects.toMatchObject(
      refusal(409, 'CALENDAR_DAY_PAST'),
    );
  });

  /** A prescription whose next delivery is due on `day`. */
  async function dueOn(
    day: string,
    {
      releasedQuantity = 30,
      validUntil = ahead(800),
      status = 'ISSUED' as 'ISSUED' | 'CLOSED',
      isSimulated = true,
    } = {},
  ) {
    const medication = await prisma.medication.create({
      data: {
        code: `cal-${randomUUID().slice(0, 8)}`,
        name: 'Synthetic',
        activePrinciple: 'Synthetic',
      },
    });
    const patient = await prisma.patient.create({
      data: {
        rut: `CAL-${randomUUID()}`,
        firstName: 'Synthetic',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated,
      },
    });
    await prisma.prescription.create({
      data: {
        patientId: patient.id,
        status,
        type: 'CHRONIC',
        validUntil: storedDay(validUntil),
        nextDispatchDate: storedDay(day),
        ...(status === 'CLOSED'
          ? {
              closedAt: new Date(),
              closedById: actorId,
              closureReason: 'Test',
            }
          : {}),
        items: {
          create: {
            medicationId: medication.id,
            quantity: 90,
            dose: 1,
            every: 1,
            everyUnit: 'DAY',
            duration: 90,
            durationUnit: 'DAY',
            releasedQuantity,
          },
        },
      },
    });
  }

  const deliveriesOn = async (day: string) =>
    (await calendar.read({ from: day, to: day })).deliveries[0]?.count ?? 0;

  it('counts the deliveries still to come on each day', async () => {
    // A day no other suite writes on: they share this database.
    const day = ahead(700);
    const before = await deliveriesOn(day);
    await dueOn(day);
    expect(await deliveriesOn(day)).toBe(before + 1);
    await dueOn(day, { releasedQuantity: 90 });
    await dueOn(day, { validUntil: ahead(699) });
    await dueOn(day, { status: 'CLOSED' });
    await dueOn(day, { isSimulated: false });
    expect(await deliveriesOn(day)).toBe(before + 1);
  });

  it('counts a delivery due today but not an overdue one', async () => {
    await dueOn(ahead(-1));
    expect(await deliveriesOn(ahead(-1))).toBe(0);
    await dueOn(ahead(0));
    expect(await deliveriesOn(ahead(0))).toBeGreaterThanOrEqual(1);
  });

  it('refuses a range that ends before it starts or is too long', async () => {
    for (const to of [ahead(-1), ahead(100)])
      await expect(calendar.read({ from: ahead(0), to })).rejects.toMatchObject(
        {
          status: 400,
          response: { details: [{ field: 'to' }] },
        },
      );
  });

  it('holds in the database that a reason and a whole removal are written', async () => {
    const data = {
      day: storedDay(ahead(7)),
      type: 'GENERAL' as const,
      blockedById: actorId,
    };
    await expect(
      prisma.calendarBlock.create({ data: { ...data, reason: '  ' } }),
    ).rejects.toThrow('CalendarBlock_reason_check');
    await expect(
      prisma.calendarBlock.create({
        data: { ...data, reason: 'x', removedAt: new Date() },
      }),
    ).rejects.toThrow('CalendarBlock_removal_check');
  });
});
