import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { env } from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { PrismaService } from '../../prisma/prisma.service';
import {
  professionalIdOf,
  seedProfessional,
} from '../../testing/professional.fixture';
import { oneItemDispatches } from '../../testing/one-item-dispatch.fixture';
import { PrescriptionsService } from '../prescriptions/prescriptions.service';
import { WarehousesService, DEFAULT_WAREHOUSE_ID } from './warehouses.service';

// Opt-in like reservation.db.spec.ts: a private loopback database that already
// ran `prisma migrate deploy`.
const url = env.NINA_APPOINTMENTS_TEST_DATABASE_URL;
const enabled =
  env.NINA_APPOINTMENTS_LIVE_TESTS === '1' &&
  typeof url === 'string' &&
  ['postgresql:', 'postgres:'].includes(new URL(url).protocol) &&
  new URL(url).hostname === '127.0.0.1';
const suite = enabled ? describe : describe.skip;

suite('warehouses against a real database', () => {
  const run = randomUUID().slice(0, 8);
  const patientId = randomUUID();
  const actorId = randomUUID();
  let encounterId: string;
  let n = 0;
  let prisma: PrismaService;
  let warehouses: WarehousesService;
  let prescriptions: PrescriptionsService;
  let dispatches: ReturnType<typeof oneItemDispatches>;

  const refusal = (status: number, code: string) => ({
    status,
    response: { code },
  });
  /** A warehouse of its own, as the admin screens create them. */
  const warehouse = async (
    data: { storageOnly?: boolean; isActive?: boolean } = {},
  ) => {
    n += 1;
    return (
      await prisma.warehouse.create({
        data: {
          code: `T${run}-${n}`.toUpperCase(),
          name: `Warehouse ${n}`,
          ...data,
        },
      })
    ).id;
  };
  /** A medication of its own, with one batch per entry. */
  const medication = async (
    ...batches: [stock: number, warehouseId?: string, expires?: string][]
  ) => {
    n += 1;
    return (
      await prisma.medication.create({
        data: {
          code: `WH-${run}-${n}`,
          name: `Medication ${n}`,
          activePrinciple: 'Test',
          batches: {
            create: batches.map(
              ([stock, warehouseId, expires = '2040-01-01'], index) => ({
                lotNumber: `WH-${run}-${n}-${index}`,
                expirationDate: new Date(expires),
                stock,
                ...(warehouseId ? { warehouseId } : {}),
              }),
            ),
          },
        },
      })
    ).id;
  };
  const prescribe = async (medicationId: string, quantity: number) => {
    const created = await prescriptions.prescribe(
      patientId,
      { encounterId, items: [{ medicationId, quantity }] },
      actorId,
    );
    return { prescriptionId: created.id, item: created.items[0] };
  };
  const dispense = (
    target: { prescriptionId: string; item: { id: string } },
    quantity: number,
    warehouseId?: string,
  ) =>
    dispatches.deliver({
      prescriptionId: target.prescriptionId,
      itemId: target.item.id,
      quantity,
      warehouseId,
    });
  const stockIn = async (medicationId: string, warehouseId: string) =>
    (
      await prisma.batch.aggregate({
        where: { medicationId, warehouseId },
        _sum: { stock: true },
      })
    )._sum.stock;
  const isActive = async (id: string) =>
    (await prisma.warehouse.findUniqueOrThrow({ where: { id } })).isActive;

  beforeAll(async () => {
    prisma = new PrismaService({ datasourceUrl: url });
    await seedProfessional(prisma, `wh-${run}`);
    await prisma.$connect();
    warehouses = new WarehousesService(prisma);
    prescriptions = new PrescriptionsService(prisma);
    dispatches = oneItemDispatches(prisma);
    await prisma.user.create({
      data: {
        id: actorId,
        username: `wh${run}`,
        passwordHash: 'not-a-real-hash',
        role: 'STUDENT',
      },
    });
    await prisma.patient.create({
      data: {
        id: patientId,
        rut: `wh-${run}`,
        firstName: 'Warehouse',
        lastName: 'Patient',
        dateOfBirth: new Date('1990-01-01'),
        isSimulated: true,
      },
    });
    encounterId = (
      await prisma.encounter.create({
        data: {
          patientId,
          professionalId: professionalIdOf(`wh-${run}`),
          date: new Date('2035-03-01T10:00:00Z'),
          status: 'IN_PROGRESS',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe('the default warehouse', () => {
    it('exists, dispenses, and takes a batch that names none', async () => {
      const id = await medication([5]);

      const [batch] = await prisma.batch.findMany({
        where: { medicationId: id },
      });
      expect(batch.warehouseId).toBe(DEFAULT_WAREHOUSE_ID);
      expect(
        await prisma.warehouse.findUniqueOrThrow({
          where: { id: DEFAULT_WAREHOUSE_ID },
        }),
      ).toMatchObject({
        code: 'FARMACIA',
        name: 'Bodega de farmacia',
        storageOnly: false,
        isActive: true,
      });
    });
  });

  describe('which stock counts', () => {
    it.each([
      ['a storage-only warehouse', { storageOnly: true }],
      ['an inactive warehouse', { isActive: false }],
    ])(
      'does not count the stock of %s for reserving, dispensing or the depleted list',
      async (_label, state) => {
        const other = await warehouse(state);
        const mixed = await medication([4], [30, other]);
        const onlyThere = await medication([30, other]);

        expect(await prescribe(mixed, 10)).toMatchObject({
          item: { reservedQuantity: 4, unreservedQuantity: 6 },
        });
        const target = await prescribe(mixed, 4);
        await expect(dispense(target, 5)).rejects.toMatchObject(
          refusal(409, 'DISPENSING_EXCEEDS_PENDING'),
        );
        const listed = (await prescriptions.depleted()).map(({ id }) => id);
        expect(listed).toContain(onlyThere);
        expect(listed).not.toContain(mixed);
        await expect(
          prescriptions.prescribe(
            patientId,
            { encounterId, items: [{ medicationId: onlyThere, quantity: 1 }] },
            actorId,
          ),
        ).rejects.toMatchObject(refusal(409, 'MEDICATION_DEPLETED'));
        expect(await stockIn(onlyThere, other)).toBe(30);
      },
    );

    it('takes a delivery from the dispensing warehouse only', async () => {
      const storage = await warehouse({ storageOnly: true });
      const id = await medication([6], [50, storage]);
      const target = await prescribe(id, 6);

      await dispense(target, 6);

      expect(await stockIn(id, DEFAULT_WAREHOUSE_ID)).toBe(0);
      expect(await stockIn(id, storage)).toBe(50);
      // What is left is in a warehouse that does not dispense: depleted.
      await expect(prescribe(id, 1)).rejects.toMatchObject(
        refusal(409, 'MEDICATION_DEPLETED'),
      );
    });

    it('waits for a state change in flight and then refuses what it removed', async () => {
      const closing = await warehouse();
      const id = await medication([10, closing]);
      const target = await prescribe(id, 6);
      let held!: () => void;
      const holding = new Promise<void>((resolve) => (held = resolve));
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      const change = prisma.$transaction(async (tx) => {
        await tx.warehouse.update({
          where: { id: closing },
          data: { isActive: false },
        });
        held();
        await released;
      });
      await holding;

      const delivery = expect(
        dispense(target, 6, closing),
      ).rejects.toMatchObject(refusal(409, 'WAREHOUSE_NOT_DISPENSING'));
      void delay(300).then(release);
      await delivery;
      await change;

      expect(await stockIn(id, closing)).toBe(10);
    });
  });

  describe('managing warehouses', () => {
    it('lists them by name, creates one and renames it', async () => {
      const created = await warehouses.create({
        code: `C${run}`.toUpperCase(),
        name: 'Bodega de pruebas',
      });

      expect(created).toMatchObject({
        name: 'Bodega de pruebas',
        storageOnly: false,
        isActive: true,
      });
      expect((await warehouses.list()).map(({ id }) => id)).toEqual(
        expect.arrayContaining([DEFAULT_WAREHOUSE_ID, created.id]),
      );
      const names = (await warehouses.list()).map(({ name }) => name);
      expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
      expect(
        await warehouses.update(created.id, { name: 'Otro nombre' }),
      ).toMatchObject({
        id: created.id,
        name: 'Otro nombre',
        code: created.code,
      });
    });

    it('refuses a code that is taken and an id that is not there', async () => {
      const created = await warehouses.create({
        code: `D${run}`.toUpperCase(),
        name: 'Taken',
      });

      await expect(
        warehouses.create({ code: created.code, name: 'Again' }),
      ).rejects.toMatchObject(refusal(409, 'WAREHOUSE_CODE_TAKEN'));
      await expect(
        warehouses.update(randomUUID(), { name: 'Nobody' }),
      ).rejects.toMatchObject(refusal(404, 'WAREHOUSE_NOT_FOUND'));
    });

    it('refuses an update that says nothing', async () => {
      await expect(
        warehouses.update(DEFAULT_WAREHOUSE_ID, {}),
      ).rejects.toMatchObject({ status: 400 });
    });

    it.each([
      ['deactivating', { isActive: false }],
      ['turning storage-only', { storageOnly: true }],
    ])(
      'refuses %s a warehouse whose stock covers issued prescriptions, and changes nothing',
      async (_label, change) => {
        const target = await warehouse();
        const id = await medication([10, target]);
        await prescribe(id, 6);

        await expect(warehouses.update(target, change)).rejects.toMatchObject(
          refusal(409, 'WAREHOUSE_STOCK_RESERVED'),
        );

        expect(
          await prisma.warehouse.findUniqueOrThrow({ where: { id: target } }),
        ).toMatchObject({ isActive: true, storageOnly: false });
      },
    );

    it('allows the change when another warehouse still covers the reservations', async () => {
      const target = await warehouse();
      const id = await medication([10, target], [6]);
      await prescribe(id, 6);

      await warehouses.update(target, { isActive: false });

      expect(await isActive(target)).toBe(false);
    });

    it('allows the change when the stock of the warehouse is expired or empty', async () => {
      const target = await warehouse();
      const id = await medication([50, target, '2020-01-01'], [0, target], [4]);
      await prescribe(id, 4);

      await warehouses.update(target, { storageOnly: true });

      expect(
        (await prisma.warehouse.findUniqueOrThrow({ where: { id: target } }))
          .storageOnly,
      ).toBe(true);
    });

    it('always changes a warehouse that only holds expired stock, even when reservations exceed what is left elsewhere', async () => {
      const covering = await warehouse();
      const expired = await warehouse();
      const id = await medication([10, covering], [50, expired, '2020-01-01']);
      await prescribe(id, 6);
      await prisma.batch.updateMany({
        where: { medicationId: id, warehouseId: covering },
        data: { stock: 2 },
      });

      await warehouses.update(expired, { isActive: false });

      expect(await isActive(expired)).toBe(false);
    });

    it('always changes a warehouse that only holds empty batches, even when reservations exceed what is left elsewhere', async () => {
      const covering = await warehouse();
      const empty = await warehouse();
      const id = await medication([10, covering], [0, empty]);
      await prescribe(id, 6);
      await prisma.batch.updateMany({
        where: { medicationId: id, warehouseId: covering },
        data: { stock: 2 },
      });

      await warehouses.update(empty, { storageOnly: true });

      expect(
        (await prisma.warehouse.findUniqueOrThrow({ where: { id: empty } }))
          .storageOnly,
      ).toBe(true);
    });

    it('ignores a batch whose expiry is not a calendar date', async () => {
      const kept = await warehouse();
      const odd = await warehouse();
      await medication([10, kept], [5, odd, '2040-01-01T10:30:00Z']);

      await warehouses.update(odd, { isActive: false });

      expect(await isActive(odd)).toBe(false);
    });

    it('refuses the second of two changes that together would strand a reservation', async () => {
      for (let round = 0; round < 10; round += 1) {
        const first = await warehouse();
        const second = await warehouse();
        const id = await medication([5, first], [5, second]);
        await prescribe(id, 4);

        const outcomes = await Promise.allSettled([
          warehouses.update(first, { isActive: false }),
          warehouses.update(second, { storageOnly: true }),
        ]);

        expect(
          outcomes.filter(({ status }) => status === 'fulfilled'),
        ).toHaveLength(1);
        for (const outcome of outcomes)
          if (outcome.status === 'rejected')
            expect(outcome.reason).toMatchObject(
              refusal(409, 'WAREHOUSE_STOCK_RESERVED'),
            );
      }
    });

    it('looks again after waiting for the warehouse when a reception added a batch meanwhile', async () => {
      const target = await warehouse();
      const elsewhere = await warehouse();
      const id = await medication([5, elsewhere]);
      // Issued prescriptions hold 8 of it, which the 5 elsewhere cannot cover:
      // it is the stock a reception is adding to `target` that backs them.
      await prisma.prescription.create({
        data: {
          patientId,
          encounterId,
          recordedById: actorId,
          status: 'ISSUED',
          items: {
            create: { medicationId: id, quantity: 8, reservedQuantity: 8 },
          },
        },
      });
      // A reception in flight: it holds the warehouse row and adds the first
      // batch of this medication to it, which nobody else can see yet.
      let commit!: () => void;
      const committed = new Promise<void>((resolve) => (commit = resolve));
      let inserted!: () => void;
      const ready = new Promise<void>((resolve) => (inserted = resolve));
      const reception = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Warehouse" WHERE "id" = ${target} FOR SHARE`;
        await tx.batch.create({
          data: {
            medicationId: id,
            warehouseId: target,
            lotNumber: 'IN-FLIGHT',
            expirationDate: new Date('2040-01-01T00:00:00Z'),
            stock: 10,
          },
        });
        inserted();
        await committed;
      });
      await ready;

      // It has no batch of this medication to lock, and waits for the row.
      const change = warehouses.update(target, { isActive: false });
      const outcome = expect(change).rejects.toMatchObject(
        refusal(409, 'WAREHOUSE_STOCK_RESERVED'),
      );
      await delay(300);
      commit();
      await reception;
      await outcome;

      expect(await isActive(target)).toBe(true);
    });

    it('gives up with WAREHOUSE_BUSY when batches keep appearing under it', async () => {
      const target = await warehouse();
      const stray = jest
        .spyOn(
          WarehousesService.prototype as unknown as {
            strayBatches: () => Promise<string[]>;
          },
          'strayBatches',
        )
        .mockResolvedValue(['a-batch-it-never-locked']);

      try {
        await expect(
          warehouses.update(target, { isActive: false }),
        ).rejects.toMatchObject(refusal(409, 'WAREHOUSE_BUSY'));
        expect(stray).toHaveBeenCalledTimes(3);
      } finally {
        stray.mockRestore();
      }
      expect(await isActive(target)).toBe(true);
    });

    it('does not answer busy to a change that does not stop the warehouse from dispensing', async () => {
      const target = await warehouse();
      const stored = await warehouse({ storageOnly: true });
      const stray = jest
        .spyOn(
          WarehousesService.prototype as unknown as {
            strayBatches: () => Promise<string[]>;
          },
          'strayBatches',
        )
        .mockResolvedValue(['a-batch-it-never-locked']);

      try {
        await warehouses.update(target, { name: 'Renamed' });
        await warehouses.update(stored, { isActive: false });
        await warehouses.update(stored, { storageOnly: false });
      } finally {
        stray.mockRestore();
      }
      expect(await isActive(target)).toBe(true);
    });

    it('allows the change when nothing is reserved, and turning it back on', async () => {
      const target = await warehouse();
      await medication([10, target]);

      await warehouses.update(target, { isActive: false });
      expect(await isActive(target)).toBe(false);
      await warehouses.update(target, { isActive: true });
      expect(await isActive(target)).toBe(true);
    });

    it('does not deadlock with a prescription that already sees a lot the change did not', async () => {
      const target = await warehouse();
      const [fresh, shared, last] = [
        await medication(),
        await medication(),
        await medication(),
      ];
      // By id: the lot that appears, one both need, and one that is held.
      const lot = (first: string, medicationId: string) =>
        prisma.batch.create({
          data: {
            id: `${first.repeat(8)}${randomUUID().slice(8)}`,
            medicationId,
            warehouseId: target,
            lotNumber: `WH-${run}-${first}`,
            expirationDate: new Date('2040-01-01T00:00:00Z'),
            stock: 10,
          },
        });
      await lot('8', shared);
      const held = await lot('f', last);
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const ready = new Promise<void>((resolve) => (locked = resolve));
      const holder = prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Batch" WHERE "id" = ${held.id} FOR UPDATE`;
        locked();
        await released;
      });
      await ready;

      // The change locks the shared lot and waits for the held one.
      const change = warehouses.update(target, { storageOnly: true });
      const refused = expect(change).rejects.toMatchObject(
        refusal(409, 'WAREHOUSE_STOCK_RESERVED'),
      );
      await delay(300);
      // The prescription locks the new lot and waits for the shared one.
      await lot('0', fresh);
      const prescribed = prescriptions.prescribe(
        patientId,
        {
          encounterId,
          items: [
            { medicationId: fresh, quantity: 1 },
            { medicationId: shared, quantity: 1 },
          ],
        },
        actorId,
      );
      const issued = expect(prescribed).resolves.toMatchObject({
        status: 'ISSUED',
      });
      await delay(300);
      release();
      await holder;

      await issued;
      await refused;
    });

    it('lets the reservation be delivered or the change be refused, never both undone', async () => {
      for (let round = 0; round < 8; round += 1) {
        const target = await warehouse();
        const id = await medication([10, target]);
        const reserved = await prescribe(id, 6);

        const [delivery, change] = await Promise.allSettled([
          dispense(reserved, 6, target),
          warehouses.update(target, { isActive: false }),
        ]);

        expect(delivery.status).toBe('fulfilled');
        if (change.status === 'rejected')
          expect(change.reason).toMatchObject(
            refusal(409, 'WAREHOUSE_STOCK_RESERVED'),
          );
        expect(await stockIn(id, target)).toBe(4);
      }
    });
  });
});
