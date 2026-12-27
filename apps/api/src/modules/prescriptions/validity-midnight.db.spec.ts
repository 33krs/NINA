import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { DispatchReversalService } from '../pharmacy/dispatch-reversal.service';
import { PharmacyDispatchService } from '../pharmacy/pharmacy-dispatch.service';
import { PatientDispensingService } from './patient-dispensing.service';
import { PrescriptionsService } from './prescriptions.service';
import { StockService } from '../stock/stock.service';
import { PrismaService } from '../../prisma/prisma.service';
import { seedProfessional } from '../../testing/professional.fixture';

const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const suite =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' && url ? describe : describe.skip;
const CENTRAL = '00000000-0000-4000-8000-000000000001';

/** Only Date is faked: the driver keeps its real timers. */
const at = (iso: string) => {
  jest.useFakeTimers({
    doNotFake: [
      'nextTick',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'queueMicrotask',
      'hrtime',
      'performance',
    ],
  });
  jest.setSystemTime(new Date(iso));
};

suite('validity across Chile midnight', () => {
  const run = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  let prisma: PrismaService;
  let service: PrescriptionsService;
  let dispensing: PatientDispensingService;
  let stock: StockService;
  let n = 0;

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await prisma.$connect();
    await prisma.user.create({
      data: {
        id: actorId,
        username: `mid${run}`,
        passwordHash: 'x',
        role: 'STUDENT',
      },
    });
    service = new PrescriptionsService(prisma);
    const locks = {
      withPrescriptionLock: <T>(_id: string, work: () => Promise<T>) => work(),
    } as never;
    dispensing = new PatientDispensingService(
      prisma,
      new PharmacyDispatchService(prisma, locks),
      service,
      new DispatchReversalService(prisma, locks),
    );
    stock = new StockService(prisma);
  });
  afterAll(async () => {
    jest.useRealTimers();
    await prisma.$disconnect();
  });

  const world = async (quantity = 10) => {
    n += 1;
    const patientId = (
      await prisma.patient.create({
        data: {
          rut: `mid-${run}-${n}`,
          firstName: 'M',
          lastName: 'N',
          dateOfBirth: new Date('1990-01-01'),
          isSimulated: true,
        },
      })
    ).id;
    const professionalId = await seedProfessional(prisma, `mid-${run}`);
    const encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId,
          date: new Date(),
          status: 'IN_PROGRESS',
        },
      })
    ).id;
    const medication = await prisma.medication.create({
      data: {
        code: `MID-${run}-${n}`,
        name: `mid ${n}`,
        activePrinciple: 'S',
        batches: {
          create: [
            {
              lotNumber: `MID-${run}-${n}`,
              expirationDate: new Date('2099-01-01'),
              stock: quantity,
            },
          ],
        },
      },
      include: { batches: true },
    });
    return {
      patientId,
      encounterId,
      medicationId: medication.id,
      batchId: medication.batches[0].id,
    };
  };
  type World = Awaited<ReturnType<typeof world>>;
  const prescribe = (
    w: World,
    extra: Record<string, unknown> = {},
    quantity = 4,
  ) =>
    service.prescribe(
      w.patientId,
      {
        encounterId: w.encounterId,
        items: [{ medicationId: w.medicationId, quantity }],
        ...extra,
      } as never,
      actorId,
    );
  const reservedNow = async (w: World) =>
    (await stock.list()).find((e) => e.article.id === w.medicationId)!.reserved;
  const dispatch = (w: World, p: Awaited<ReturnType<typeof prescribe>>) =>
    dispensing.dispatch(
      w.patientId,
      p.id,
      {
        eventId: randomUUID(),
        warehouseId: CENTRAL,
        items: [
          {
            itemId: p.items[0].id,
            lots: [{ batchId: w.batchId, quantity: 4 }],
          },
        ],
      } as never,
      actorId,
    );
  const ids = async (state: 'TO_DISPATCH' | 'EXPIRED', w: World) =>
    (
      await service.queue({
        page: 1,
        state: [state],
        medicationId: w.medicationId,
      } as never)
    ).items.map((p) => p.id);
  const code = (c: string) => ({ response: { code: c } });

  it('counts the default days from the Chile day, not the UTC one', async () => {
    const w = await world();
    at('2026-12-26T02:30:00.000Z'); // 25 December 23:30 in Chile
    const p = await prescribe(w);
    expect(p.validUntil).toBe('2027-01-24');
    const today = await prescribe(w, { validUntil: '2026-12-25' });
    expect(today.state).toBe('TO_DISPATCH');
    await expect(
      prescribe(w, { validUntil: '2027-12-26' }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      prescribe(w, { validUntil: '2026-12-24' }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it.each([
    [
      'summer',
      '2027-01-10',
      '2027-01-11T02:59:59.999Z',
      '2027-01-11T03:00:00.000Z',
    ],
    // Clocks go back at midnight of 3 April 2027: 23:00 comes twice.
    [
      'autumn change',
      '2027-04-03',
      '2027-04-04T03:59:59.999Z',
      '2027-04-04T04:00:00.000Z',
    ],
  ])(
    'holds until the last instant of the day (%s)',
    async (_label, day, last, next) => {
      const w = await world();
      at('2027-01-02T15:00:00.000Z');
      const p = await prescribe(w, { type: 'CHRONIC', validUntil: day });
      at(last);
      expect((await service.get(p.id)).state).toBe('TO_DISPATCH');
      expect(await ids('TO_DISPATCH', w)).toEqual([p.id]);
      expect(await ids('EXPIRED', w)).toEqual([]);
      expect(await reservedNow(w)).toBe(4);
      await expect(service.dispatchOptions(p.id)).resolves.toBeDefined();
      at(next);
      expect((await service.get(p.id)).state).toBe('EXPIRED');
      expect(await ids('TO_DISPATCH', w)).toEqual([]);
      expect(await ids('EXPIRED', w)).toEqual([p.id]);
      expect(await reservedNow(w)).toBe(0);
      await expect(service.dispatchOptions(p.id)).rejects.toMatchObject(
        code('PRESCRIPTION_EXPIRED'),
      );
      await expect(dispatch(w, p)).rejects.toMatchObject(
        code('PRESCRIPTION_EXPIRED'),
      );
      await expect(
        service.cancel(w.patientId, p.id, actorId),
      ).rejects.toMatchObject(code('PRESCRIPTION_EXPIRED'));
      at(last);
      await expect(dispatch(w, p)).resolves.toMatchObject({
        status: 'DISPENSED',
      });
    },
  );

  it('frees the reservation for the next prescription the next day', async () => {
    const w = await world(4);
    at('2027-02-01T12:00:00.000Z');
    await prescribe(w, { validUntil: '2027-02-01' });
    expect((await prescribe(w)).items[0].reservedQuantity).toBe(0);
    at('2027-02-02T12:00:00.000Z');
    expect((await prescribe(w)).items[0].reservedQuantity).toBe(4);
  });
});
