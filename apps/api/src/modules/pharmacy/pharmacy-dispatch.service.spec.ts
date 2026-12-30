import { PrescriptionStatus, Prisma } from '@prisma/client';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import type { PrismaService } from '../../prisma/prisma.service';
import { PharmacyDispatchService } from './pharmacy-dispatch.service';
import type { PharmacyLockService } from './pharmacy-lock.service';

const request = {
  prescriptionId: 'prescription',
  eventId: '11111111-1111-4111-8111-111111111111',
  warehouseId: 'warehouse',
  items: [{ itemId: 'item', lots: [{ batchId: 'batch', quantity: 2 }] }],
};
const item = {
  id: 'item',
  medicationId: 'medication',
  quantity: 2,
  reservedQuantity: 0,
};
const batch = {
  id: 'batch',
  stock: 5,
  medicationId: item.medicationId,
  warehouseId: 'warehouse',
  expirationDate: new Date('2035-01-01T00:00:00.000Z'),
};
const allocation = {
  batchId: batch.id,
  prescriptionItemId: item.id,
  quantity: 1,
  batch: { medicationId: item.medicationId },
  dispensing: { prescriptionId: request.prescriptionId },
};
/** The stored row of `request`, as a repeat finds it. */
const stored = {
  prescriptionId: request.prescriptionId,
  warehouseId: request.warehouseId,
  recipientRut: null,
  recipientName: null,
  recipientRelationship: null,
  homeDeliveryBy: null,
  homeDeliveryAt: null,
  allocations: [{ ...allocation, quantity: 2 }],
  shortages: [],
};

describe('PharmacyDispatchService (transaction dependency double)', () => {
  let patientStatus: string;
  let status: PrescriptionStatus;
  let validUntil: Date | null;
  /** Runs when the batches are locked, as a wait for their lock would. */
  let onBatchLock: () => void;
  const tx = {
    $queryRaw: jest.fn(async (query: TemplateStringsArray) => {
      const sql = query.join('?');
      if (sql.includes('FROM "Prescription"'))
        return [{ id: request.prescriptionId, patientStatus }];
      if (sql.includes('FROM "Warehouse"'))
        return [{ id: 'warehouse', isActive: true, storageOnly: false }];
      if (!sql.includes('FROM "Batch"')) return [];
      onBatchLock();
      return [batch];
    }),
    prescription: {
      findUniqueOrThrow: jest.fn(async () => ({
        id: request.prescriptionId,
        status,
        validUntil,
        items: [item],
      })),
      update: jest.fn(async () => ({})),
    },
    prescriptionDispensing: {
      findUnique: jest.fn(async (): Promise<typeof stored | null> => null),
      create: jest.fn(async () => ({})),
    },
    prescriptionDispensingAllocation: {
      findMany: jest.fn(async (): Promise<(typeof allocation)[]> => []),
    },
    prescriptionDispensedOutbox: { create: jest.fn(async () => ({})) },
    batch: { updateMany: jest.fn(async () => ({ count: 1 })) },
    prescriptionItem: {
      groupBy: jest.fn(async () => []),
      update: jest.fn(async () => ({})),
    },
  };
  const prisma = {
    $transaction:
      jest.fn<
        (
          work: (client: typeof tx) => Promise<unknown>,
          options: unknown,
        ) => Promise<unknown>
      >(),
  };
  const lock = {
    withPrescriptionLock: <T>(_id: string, work: () => Promise<T>) => work(),
  } as Pick<PharmacyLockService, 'withPrescriptionLock'> as PharmacyLockService;
  const service = new PharmacyDispatchService(
    prisma as unknown as PrismaService,
    lock,
  );
  const nothingWritten = () => {
    expect(tx.batch.updateMany).not.toHaveBeenCalled();
    expect(tx.prescriptionDispensing.create).not.toHaveBeenCalled();
    expect(tx.prescription.update).not.toHaveBeenCalled();
    expect(tx.prescriptionDispensedOutbox.create).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.$transaction.mockImplementation(async (work) => work(tx));
    jest.useFakeTimers().setSystemTime(new Date('2026-10-11T12:00:00Z'));
    patientStatus = 'ACTIVE';
    status = PrescriptionStatus.ISSUED;
    validUntil = null;
    onBatchLock = () => undefined;
  });
  afterEach(() => jest.useRealTimers());

  it('locks, decrements conditionally and queues the event in a ReadCommitted transaction', async () => {
    await service.dispatch(request);

    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    });
    expect(tx.$queryRaw.mock.calls[0][0].join('?')).toMatch(
      /FOR UPDATE OF "pr" FOR SHARE OF "p"/,
    );
    expect(tx.batch.updateMany).toHaveBeenCalledWith({
      where: { id: 'batch', stock: { gte: 2 } },
      data: { stock: { decrement: 2 } },
    });
    expect(tx.prescriptionDispensedOutbox.create).toHaveBeenCalledWith({
      data: { id: request.eventId, prescriptionId: request.prescriptionId },
    });
  });

  it.each([0, 2])(
    'requires each decrement to affect one row, not %i',
    async (count) => {
      tx.batch.updateMany.mockResolvedValueOnce({ count });

      await expect(service.dispatch(request)).rejects.toMatchObject({
        response: { code: 'DISPENSING_FAILED' },
      });
      expect(tx.prescriptionDispensing.create).not.toHaveBeenCalled();
      expect(tx.prescription.update).not.toHaveBeenCalled();
    },
  );

  it('propagates an outbox insertion failure out of the transaction', async () => {
    const failure = new Error('outbox insert failed');
    tx.prescriptionDispensedOutbox.create.mockRejectedValueOnce(failure);

    await expect(service.dispatch(request)).rejects.toBe(failure);
  });

  it('refuses a passive patient before touching stock', async () => {
    patientStatus = 'PASSIVE';

    await expect(service.dispatch(request)).rejects.toMatchObject({
      response: { code: 'PATIENT_PASSIVE' },
    });
    nothingWritten();
  });

  it.each([PrescriptionStatus.DISPENSED, PrescriptionStatus.CANCELLED])(
    'refuses a new delivery on %s',
    async (ended) => {
      status = ended;

      await expect(service.dispatch(request)).rejects.toMatchObject({
        response: { code: 'PRESCRIPTION_NOT_ISSUED' },
      });
      nothingWritten();
    },
  );

  it.each([
    [PrescriptionStatus.DISPENSED, 'ACTIVE'],
    [PrescriptionStatus.CANCELLED, 'ACTIVE'],
    [PrescriptionStatus.ISSUED, 'PASSIVE'],
  ])(
    'answers a repeat on %s for an %s patient without writes',
    async (ended, patient) => {
      status = ended;
      patientStatus = patient;
      tx.prescriptionDispensing.findUnique.mockResolvedValueOnce(stored);

      await expect(service.dispatch(request)).resolves.toBeUndefined();
      nothingWritten();
    },
  );

  it.each([
    { ...allocation, dispensing: { prescriptionId: 'foreign' } },
    { ...allocation, prescriptionItemId: 'foreign' },
    { ...allocation, batch: { medicationId: 'foreign' } },
  ])('refuses a history that does not add up: %j', async (row) => {
    tx.prescriptionDispensingAllocation.findMany.mockResolvedValueOnce([row]);

    await expect(service.dispatch(request)).rejects.toMatchObject({
      response: { code: 'DISPENSING_FAILED' },
    });
    expect(tx.prescriptionDispensingAllocation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { dispensing: { prescriptionId: request.prescriptionId } },
            { prescriptionItem: { prescriptionId: request.prescriptionId } },
          ],
          dispensing: { reversal: null },
        },
      }),
    );
    nothingWritten();
  });

  it('evaluates expiry after waiting for the batch locks', async () => {
    onBatchLock = () => jest.setSystemTime(new Date('2035-01-02T12:00:00Z'));

    await expect(service.dispatch(request)).rejects.toMatchObject({
      response: { code: 'LOT_NOT_AVAILABLE' },
    });
    nothingWritten();
  });

  // The clock of these tests is 2026-10-11 in Santiago.
  it('refuses an expired prescription', async () => {
    validUntil = new Date('2026-10-10T00:00:00.000Z');

    await expect(service.dispatch(request)).rejects.toMatchObject({
      response: { code: 'PRESCRIPTION_EXPIRED' },
    });
    nothingWritten();
  });

  it('delivers on the last day of its validity', async () => {
    validUntil = new Date('2026-10-11T00:00:00.000Z');

    await expect(service.dispatch(request)).resolves.toBeUndefined();
    expect(tx.prescriptionDispensing.create).toHaveBeenCalled();
  });

  it('refuses one that expires while waiting for the batch locks', async () => {
    validUntil = new Date('2026-10-11T00:00:00.000Z');
    onBatchLock = () => jest.setSystemTime(new Date('2026-10-12T12:00:00Z'));

    await expect(service.dispatch(request)).rejects.toMatchObject({
      response: { code: 'PRESCRIPTION_EXPIRED' },
    });
    nothingWritten();
  });

  it('answers a repeat on an expired prescription without writes', async () => {
    validUntil = new Date('2026-10-10T00:00:00.000Z');
    tx.prescriptionDispensing.findUnique.mockResolvedValueOnce(stored);

    await expect(service.dispatch(request)).resolves.toBeUndefined();
    nothingWritten();
  });
});
