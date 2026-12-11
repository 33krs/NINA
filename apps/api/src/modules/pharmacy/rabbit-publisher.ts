import { connect, type ChannelModel, type ConfirmChannel } from 'amqplib';
import { Buffer } from 'node:buffer';
import { clearTimeout, setTimeout } from 'node:timers';
import { URL } from 'node:url';
import type { DispensedEvent, EventPublisher } from './outbox-publisher';

export const PHARMACY_EXCHANGE = 'nina.pharmacy';
export const DISPENSED_ROUTING_KEY = 'PrescriptionDispensed';
export const DISPENSED_QUEUE = 'nina.prescription-dispensed.v1';

export function validateRabbitUrl(value: string | undefined): string {
  if (!value) throw new Error('RabbitMQ URL is required');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('RabbitMQ URL is invalid');
  }
  if (
    !['amqp:', 'amqps:'].includes(url.protocol) ||
    !url.username ||
    !url.password
  )
    throw new Error('RabbitMQ URL requires credentials');
  if (
    url.protocol === 'amqp:' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
    throw new Error('Remote RabbitMQ requires TLS');
  return value;
}

export function consumerRabbitUrl(value: string | undefined): string {
  const url = new URL(validateRabbitUrl(value));
  if (!url.searchParams.has('heartbeat'))
    url.searchParams.set('heartbeat', '10');
  return url.toString();
}

/** Each event gets a dedicated connection and confirm channel. */
export class RabbitEventPublisher implements EventPublisher {
  constructor(private readonly url: string) {}

  async publish(
    event: DispensedEvent,
    onConfirmed: () => void = () => undefined,
  ): Promise<void> {
    let connection: ChannelModel | undefined;
    let channel: ConfirmChannel | undefined;
    try {
      connection = await connect(this.url, { timeout: 5000 });
      connection.on('error', () => undefined);
      channel = await connection.createConfirmChannel();
      channel.on('error', () => undefined);
      await channel.assertExchange(PHARMACY_EXCHANGE, 'direct', {
        durable: true,
      });
      await publishDispensedEvent(channel, event);
      onConfirmed();
    } finally {
      if (channel) await channel.close().catch(() => undefined);
      if (connection) await connection.close().catch(() => undefined);
    }
  }
}

/** The caller must use a dedicated confirm channel for one publication. */
export function publishConfirmed(
  channel: ConfirmChannel,
  event: DispensedEvent,
  timeoutMs = 5000,
): Promise<void> {
  return publishTo(channel, event, '', DISPENSED_QUEUE, true, timeoutMs);
}

export async function publishDispensedEvent(
  channel: ConfirmChannel,
  event: DispensedEvent,
): Promise<void> {
  await publishConfirmed(channel, event);
  await publishTo(
    channel,
    event,
    PHARMACY_EXCHANGE,
    DISPENSED_ROUTING_KEY,
    false,
    5000,
  );
}

function publishTo(
  channel: ConfirmChannel,
  event: DispensedEvent,
  exchange: string,
  routingKey: string,
  mandatory: boolean,
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let returned = false;
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      channel.removeListener('return', onReturn);
      channel.removeListener('close', onClose);
      channel.removeListener('error', onError);
      if (error) reject(error);
      else resolve();
    };
    const onReturn = () => {
      returned = true;
    };
    const onClose = () => finish(new Error('Publisher channel closed'));
    const onError = () => finish(new Error('Publisher channel failed'));
    const timer = setTimeout(
      () => finish(new Error('Publisher confirmation timed out')),
      timeoutMs,
    );
    channel.on('return', onReturn);
    channel.on('close', onClose);
    channel.on('error', onError);
    try {
      channel.publish(
        exchange,
        routingKey,
        Buffer.from(
          JSON.stringify({
            type: DISPENSED_ROUTING_KEY,
            version: 1,
            eventId: event.id,
            prescriptionId: event.prescriptionId,
          }),
        ),
        {
          mandatory,
          persistent: true,
          contentType: 'application/json',
          messageId: event.id,
        },
        (error: Error | null) => {
          if (error) finish(error);
          else if (returned) finish(new Error('Message was not routed'));
          else finish();
        },
      );
    } catch (error) {
      finish(error instanceof Error ? error : new Error('Publisher failed'));
    }
  });
}
