import { describe, expect, it, jest } from '@jest/globals';
import {
  dispatchPendingOutbox,
  type OutboxStore,
  type EventPublisher,
} from './outbox-publisher';

describe('dispatchPendingOutbox', () => {
  const row = { id: 'event-id', prescriptionId: 'prescription-id' };

  function setup(rows = [row]) {
    const tx = {
      $queryRaw: jest.fn<() => Promise<typeof rows>>().mockResolvedValue(rows),
      prescriptionDispensedOutbox: {
        update: jest.fn<() => Promise<unknown>>().mockResolvedValue({}),
      },
    };
    const store = {
      $transaction: jest.fn(
        async (operation: (transaction: typeof tx) => Promise<unknown>) =>
          operation(tx),
      ),
    };
    const publisher = {
      publish: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    };
    return {
      tx,
      store: store as unknown as OutboxStore,
      publisher: publisher as EventPublisher,
    };
  }

  it('marks a locked event published only after publishing succeeds', async () => {
    const { tx, store, publisher } = setup();
    await expect(dispatchPendingOutbox(store, publisher)).resolves.toBe(true);
    expect(publisher.publish).toHaveBeenCalledWith(row);
    expect(tx.prescriptionDispensedOutbox.update).toHaveBeenCalledWith({
      where: { id: row.id },
      data: { publishedAt: expect.any(Date) },
    });
  });

  it('leaves the event pending when publishing fails', async () => {
    const { tx, store, publisher } = setup();
    const failure = new Error('broker unavailable');
    (publisher.publish as jest.Mock<() => Promise<void>>).mockRejectedValue(
      failure,
    );
    await expect(dispatchPendingOutbox(store, publisher)).rejects.toBe(failure);
    expect(tx.prescriptionDispensedOutbox.update).not.toHaveBeenCalled();
  });

  it('does not mark the event until the broker confirms', async () => {
    const { tx, store, publisher } = setup();
    let confirm!: () => void;
    (publisher.publish as jest.Mock<() => Promise<void>>).mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          confirm = resolve;
        }),
    );
    const pending = dispatchPendingOutbox(store, publisher);
    await Promise.resolve();
    expect(tx.prescriptionDispensedOutbox.update).not.toHaveBeenCalled();
    confirm();
    await expect(pending).resolves.toBe(true);
    expect(tx.prescriptionDispensedOutbox.update).toHaveBeenCalledTimes(1);
  });

  it('does not publish when no pending row is available', async () => {
    const { tx, store, publisher } = setup([]);
    await expect(dispatchPendingOutbox(store, publisher)).resolves.toBe(false);
    expect(publisher.publish).not.toHaveBeenCalled();
    expect(tx.prescriptionDispensedOutbox.update).not.toHaveBeenCalled();
  });

  it('retries the same event if recording publication fails after confirmation', async () => {
    const { tx, store, publisher } = setup();
    tx.prescriptionDispensedOutbox.update.mockRejectedValueOnce(
      new Error('database unavailable'),
    );
    await expect(dispatchPendingOutbox(store, publisher)).rejects.toThrow(
      'database unavailable',
    );
    await expect(dispatchPendingOutbox(store, publisher)).resolves.toBe(true);
    expect(publisher.publish).toHaveBeenCalledTimes(2);
    expect(publisher.publish).toHaveBeenNthCalledWith(1, row);
    expect(publisher.publish).toHaveBeenNthCalledWith(2, row);
  });
});
