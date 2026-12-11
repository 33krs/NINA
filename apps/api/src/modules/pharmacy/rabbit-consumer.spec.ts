import { describe, expect, it, jest } from '@jest/globals';
import type { Channel } from 'amqplib';
import { Buffer } from 'node:buffer';
import { setImmediate } from 'node:timers';
import { configureRabbitConsumer } from './rabbit-consumer';
import type { ConsumerStore } from './dispensed-consumer';

describe('configureRabbitConsumer', () => {
  it('uses a durable queue and explicit acknowledgements', async () => {
    const channel = {
      assertExchange: jest.fn<() => Promise<unknown>>().mockResolvedValue({}),
      assertQueue: jest
        .fn<() => Promise<unknown>>()
        .mockResolvedValue({ queue: 'nina.prescription-dispensed.v1' }),
      bindQueue: jest.fn<() => Promise<unknown>>().mockResolvedValue({}),
      prefetch: jest.fn<() => Promise<unknown>>().mockResolvedValue({}),
      consume: jest
        .fn<() => Promise<unknown>>()
        .mockResolvedValue({ consumerTag: 'tag' }),
    };
    await configureRabbitConsumer(
      channel as unknown as Channel,
      {} as ConsumerStore,
      () => {},
    );
    expect(channel.assertExchange).toHaveBeenCalledWith(
      'nina.pharmacy',
      'direct',
      { durable: true },
    );
    expect(channel.assertQueue).toHaveBeenCalledWith(
      'nina.prescription-dispensed.v1',
      { durable: true },
    );
    expect(channel.bindQueue).toHaveBeenCalledWith(
      'nina.prescription-dispensed.v1',
      'nina.pharmacy',
      'PrescriptionDispensed',
    );
    expect(channel.prefetch).toHaveBeenCalledWith(1);
    expect(channel.consume).toHaveBeenCalledWith(
      'nina.prescription-dispensed.v1',
      expect.any(Function),
      { noAck: false },
    );
  });

  it('closes the channel after requeueing a database failure', async () => {
    const channel = {
      assertExchange: jest.fn<() => Promise<unknown>>().mockResolvedValue({}),
      assertQueue: jest.fn<() => Promise<unknown>>().mockResolvedValue({}),
      bindQueue: jest.fn<() => Promise<unknown>>().mockResolvedValue({}),
      prefetch: jest.fn<() => Promise<unknown>>().mockResolvedValue({}),
      consume: jest
        .fn<(...args: unknown[]) => Promise<unknown>>()
        .mockResolvedValue({}),
      close: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
      ack: jest.fn(),
      nack: jest.fn(),
      reject: jest.fn(),
    };
    const store = {
      $transaction: jest
        .fn<() => Promise<unknown>>()
        .mockRejectedValue(new Error('unavailable')),
    } as unknown as ConsumerStore;
    await configureRabbitConsumer(
      channel as unknown as Channel,
      store,
      () => {},
    );
    const eventId = '11111111-1111-4111-8111-111111111111';
    const message = {
      content: Buffer.from(
        JSON.stringify({
          type: 'PrescriptionDispensed',
          version: 1,
          eventId,
          prescriptionId: 'synthetic',
        }),
      ),
      properties: { messageId: eventId },
    };
    (channel.consume.mock.calls[0][1] as (message: unknown) => void)(message);
    await new Promise((resolve) => setImmediate(resolve));
    expect(channel.nack).toHaveBeenCalledWith(message, false, true);
    expect(channel.close).toHaveBeenCalledTimes(1);
  });
});
