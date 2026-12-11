import { Buffer } from 'node:buffer';
import { describe, expect, it, jest } from '@jest/globals';
import type { ConsumeMessage } from 'amqplib';
import {
  consumeDispensedMessage,
  type ConsumerStore,
} from './dispensed-consumer';

const eventId = '11111111-1111-4111-8111-111111111111';
const event = {
  type: 'PrescriptionDispensed',
  version: 1,
  eventId,
  prescriptionId: 'prescription',
};
const message = {
  content: Buffer.from(JSON.stringify(event)),
  properties: { messageId: eventId },
} as ConsumeMessage;

function setup(count = 1) {
  const tx = {
    prescriptionDispensedInbox: {
      createMany: jest
        .fn<() => Promise<{ count: number }>>()
        .mockResolvedValue({ count }),
      findUniqueOrThrow: jest
        .fn<() => Promise<{ prescriptionId: string }>>()
        .mockResolvedValue({ prescriptionId: event.prescriptionId }),
    },
  };
  const store = {
    $transaction: jest.fn(
      async (operation: (value: typeof tx) => Promise<unknown>) =>
        operation(tx),
    ),
  } as unknown as ConsumerStore;
  const channel = { ack: jest.fn(), nack: jest.fn(), reject: jest.fn() };
  const report = jest.fn();
  return { tx, store, channel, report };
}

describe('consumeDispensedMessage', () => {
  it('stores a new event before acknowledging it', async () => {
    const { tx, store, channel, report } = setup();
    await consumeDispensedMessage(message, store, channel, report);
    expect(tx.prescriptionDispensedInbox.createMany).toHaveBeenCalledWith({
      data: [{ eventId, prescriptionId: event.prescriptionId }],
      skipDuplicates: true,
    });
    expect(channel.ack).toHaveBeenCalledWith(message);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('acknowledges an identical duplicate without processing it again', async () => {
    const { store, channel, report } = setup(0);
    await consumeDispensedMessage(message, store, channel, report);
    expect(channel.ack).toHaveBeenCalledWith(message);
    expect(report).not.toHaveBeenCalled();
  });

  it('does not acknowledge before the inbox transaction commits', async () => {
    let commit!: (value: boolean) => void;
    const store = {
      $transaction: jest.fn(
        () =>
          new Promise<boolean>((resolve) => {
            commit = resolve;
          }),
      ),
    } as unknown as ConsumerStore;
    const { channel, report } = setup();
    const pending = consumeDispensedMessage(message, store, channel, report);
    expect(channel.ack).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    commit(true);
    await pending;
    expect(channel.ack).toHaveBeenCalledWith(message);
  });

  it('acknowledges a committed receipt even if logging fails', async () => {
    const { store, channel } = setup();
    await consumeDispensedMessage(message, store, channel, () => {
      throw new Error('log failure');
    });
    expect(channel.ack).toHaveBeenCalledWith(message);
  });

  it('requeues a transient database failure without acknowledging', async () => {
    const { tx, store, channel, report } = setup();
    tx.prescriptionDispensedInbox.createMany.mockRejectedValue(
      new Error('database unavailable'),
    );
    await consumeDispensedMessage(message, store, channel, report);
    expect(channel.ack).not.toHaveBeenCalled();
    expect(channel.nack).toHaveBeenCalledWith(message, false, true);
  });

  it('rejects malformed events and conflicting duplicates without requeue', async () => {
    const { tx, store, channel, report } = setup(0);
    const invalid = {
      ...message,
      properties: { messageId: 'different' },
    } as ConsumeMessage;
    await consumeDispensedMessage(invalid, store, channel, report);
    expect(channel.reject).toHaveBeenCalledWith(invalid, false);
    tx.prescriptionDispensedInbox.findUniqueOrThrow.mockResolvedValue({
      prescriptionId: 'other',
    });
    await consumeDispensedMessage(message, store, channel, report);
    expect(channel.reject).toHaveBeenCalledWith(message, false);
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('rejects a prescription ID containing a NUL before opening a transaction', async () => {
    const { store, channel, report } = setup();
    const invalid = {
      ...message,
      content: Buffer.from(
        JSON.stringify({ ...event, prescriptionId: 'bad\u0000id' }),
      ),
    } as ConsumeMessage;
    await consumeDispensedMessage(invalid, store, channel, report);
    expect(store.$transaction).not.toHaveBeenCalled();
    expect(channel.reject).toHaveBeenCalledWith(invalid, false);
    expect(channel.nack).not.toHaveBeenCalled();
  });

  it('reports malformed and conflicting events after rejecting them', async () => {
    const { tx, store, channel, report } = setup(0);
    const rejected = jest.fn(() => {
      expect(channel.reject).toHaveBeenCalledTimes(rejected.mock.calls.length);
    });
    const invalid = {
      ...message,
      properties: { messageId: 'different' },
    } as ConsumeMessage;
    await expect(
      consumeDispensedMessage(invalid, store, channel, report, rejected),
    ).resolves.toBe(false);
    tx.prescriptionDispensedInbox.findUniqueOrThrow.mockResolvedValue({
      prescriptionId: 'other',
    });
    await expect(
      consumeDispensedMessage(message, store, channel, report, rejected),
    ).resolves.toBe(false);
    expect(rejected).toHaveBeenCalledTimes(2);
    expect(report).not.toHaveBeenCalled();
    expect(channel.ack).not.toHaveBeenCalled();
  });

  it('keeps rejecting when the rejection report fails', async () => {
    const { store, channel, report } = setup();
    const invalid = {
      ...message,
      properties: { messageId: 'different' },
    } as ConsumeMessage;
    await expect(
      consumeDispensedMessage(invalid, store, channel, report, () => {
        throw new Error('logging unavailable');
      }),
    ).resolves.toBe(false);
    expect(channel.reject).toHaveBeenCalledWith(invalid, false);
  });

  it('does not report rejection for accepted or requeued events', async () => {
    const { tx, store, channel, report } = setup();
    const rejected = jest.fn();
    await consumeDispensedMessage(message, store, channel, report, rejected);
    tx.prescriptionDispensedInbox.createMany.mockRejectedValue(
      new Error('unavailable'),
    );
    await consumeDispensedMessage(message, store, channel, report, rejected);
    expect(channel.ack).toHaveBeenCalledTimes(1);
    expect(channel.nack).toHaveBeenCalledWith(message, false, true);
    expect(rejected).not.toHaveBeenCalled();
  });
});
