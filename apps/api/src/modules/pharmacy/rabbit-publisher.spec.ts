import { EventEmitter } from 'node:events';
import { URL } from 'node:url';
import { describe, expect, it, jest } from '@jest/globals';
import type { ConfirmChannel } from 'amqplib';
import {
  publishConfirmed,
  publishDispensedEvent,
  validateRabbitUrl,
  consumerRabbitUrl,
} from './rabbit-publisher';

const event = { id: 'event-id', prescriptionId: 'prescription-id' };

function makeChannel() {
  const channel = new EventEmitter();
  const publish = jest.fn<(...args: unknown[]) => boolean>();
  Object.assign(channel, { publish });
  return { channel: channel as ConfirmChannel, publish };
}

describe('publishConfirmed', () => {
  it('waits for confirmation and publishes a persistent mandatory message', async () => {
    const { channel, publish } = makeChannel();
    const pending = publishConfirmed(channel, event);
    const args = publish.mock.calls[0];
    expect(args[0]).toBe('');
    expect(args[1]).toBe('nina.prescription-dispensed.v1');
    expect(args[3]).toMatchObject({
      mandatory: true,
      persistent: true,
      messageId: event.id,
    });
    (args[4] as (error: Error | null) => void)(null);
    await expect(pending).resolves.toBeUndefined();
  });

  it('rejects an unroutable message even when the broker confirms it', async () => {
    const { channel, publish } = makeChannel();
    const pending = publishConfirmed(channel, event);
    channel.emit('return', {});
    (publish.mock.calls[0][4] as (error: Error | null) => void)(null);
    await expect(pending).rejects.toThrow('Message was not routed');
  });

  it('rejects a negative confirmation', async () => {
    const { channel, publish } = makeChannel();
    const pending = publishConfirmed(channel, event);
    (publish.mock.calls[0][4] as (error: Error | null) => void)(
      new Error('nack'),
    );
    await expect(pending).rejects.toThrow('nack');
  });

  it('rejects when the channel closes before confirmation', async () => {
    const { channel } = makeChannel();
    const pending = publishConfirmed(channel, event);
    channel.emit('close');
    await expect(pending).rejects.toThrow('Publisher channel closed');
  });

  it('rejects when the channel emits an error', async () => {
    const { channel } = makeChannel();
    const pending = publishConfirmed(channel, event);
    channel.emit('error', new Error('sensitive detail'));
    await expect(pending).rejects.toThrow('Publisher channel failed');
  });

  it('times out if the broker never confirms', async () => {
    const { channel } = makeChannel();
    await expect(publishConfirmed(channel, event, 10)).rejects.toThrow(
      'Publisher confirmation timed out',
    );
  });
});

describe('publishDispensedEvent', () => {
  it('confirms the pharmacy queue before broadcasting to the existing exchange', async () => {
    const { channel, publish } = makeChannel();
    const pending = publishDispensedEvent(channel, event);
    expect(publish.mock.calls[0][0]).toBe('');
    expect(publish.mock.calls[0][1]).toBe('nina.prescription-dispensed.v1');
    (publish.mock.calls[0][4] as (error: Error | null) => void)(null);
    await Promise.resolve();
    expect(publish.mock.calls[1][0]).toBe('nina.pharmacy');
    expect(publish.mock.calls[1][1]).toBe('PrescriptionDispensed');
    expect(publish.mock.calls[1][3]).toMatchObject({
      mandatory: false,
      persistent: true,
      messageId: event.id,
    });
    (publish.mock.calls[1][4] as (error: Error | null) => void)(null);
    await expect(pending).resolves.toBeUndefined();
  });

  it('does not broadcast if the required pharmacy queue is absent', async () => {
    const { channel, publish } = makeChannel();
    const pending = publishDispensedEvent(channel, event);
    channel.emit('return', {});
    (publish.mock.calls[0][4] as (error: Error | null) => void)(null);
    await expect(pending).rejects.toThrow('Message was not routed');
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('fails the delivery if the exchange publication is negatively confirmed', async () => {
    const { channel, publish } = makeChannel();
    const pending = publishDispensedEvent(channel, event);
    (publish.mock.calls[0][4] as (error: Error | null) => void)(null);
    await Promise.resolve();
    (publish.mock.calls[1][4] as (error: Error | null) => void)(
      new Error('nack'),
    );
    await expect(pending).rejects.toThrow('nack');
  });

  it('waits for both confirms and retains the same event on retry', async () => {
    const { channel, publish } = makeChannel();
    let settled = false;
    const first = publishDispensedEvent(channel, event).finally(() => {
      settled = true;
    });
    (publish.mock.calls[0][4] as (error: Error | null) => void)(null);
    await Promise.resolve();
    expect(settled).toBe(false);
    const firstCopy = publish.mock.calls[0][2];
    const broadcastCopy = publish.mock.calls[1][2];
    (publish.mock.calls[1][4] as (error: Error | null) => void)(
      new Error('nack'),
    );
    await expect(first).rejects.toThrow('nack');

    const retry = publishDispensedEvent(channel, event);
    expect(publish.mock.calls[2][2]).toEqual(firstCopy);
    expect(publish.mock.calls[2][3]).toMatchObject({ messageId: event.id });
    (publish.mock.calls[2][4] as (error: Error | null) => void)(null);
    await Promise.resolve();
    expect(publish.mock.calls[3][2]).toEqual(broadcastCopy);
    expect(publish.mock.calls[3][3]).toMatchObject({ messageId: event.id });
    (publish.mock.calls[3][4] as (error: Error | null) => void)(null);
    await expect(retry).resolves.toBeUndefined();
  });
});

describe('validateRabbitUrl', () => {
  it('preserves an explicitly configured heartbeat and supplies a default only when absent', () => {
    expect(
      new URL(
        consumerRabbitUrl('amqp://user:password@localhost?heartbeat=30'),
      ).searchParams.get('heartbeat'),
    ).toBe('30');
    expect(
      new URL(
        consumerRabbitUrl('amqp://user:password@localhost'),
      ).searchParams.get('heartbeat'),
    ).toBe('10');
  });
  it('requires credentials and TLS outside loopback', () => {
    expect(validateRabbitUrl('amqp://user:password@127.0.0.1:5672')).toBe(
      'amqp://user:password@127.0.0.1:5672',
    );
    expect(() => validateRabbitUrl('amqp://user:password@broker:5672')).toThrow(
      'Remote RabbitMQ requires TLS',
    );
    expect(() => validateRabbitUrl('amqps://broker')).toThrow(
      'RabbitMQ URL requires credentials',
    );
  });
});
