import type { Channel } from 'amqplib';
import {
  consumeDispensedMessage,
  type ConsumerStore,
} from './dispensed-consumer';
import { DISPENSED_ROUTING_KEY, PHARMACY_EXCHANGE } from './rabbit-publisher';

export const DISPENSED_QUEUE = 'nina.prescription-dispensed.v1';

export async function configureRabbitConsumer(
  channel: Channel,
  store: ConsumerStore,
  report: () => void,
): Promise<void> {
  await channel.assertExchange(PHARMACY_EXCHANGE, 'direct', { durable: true });
  await channel.assertQueue(DISPENSED_QUEUE, { durable: true });
  await channel.bindQueue(
    DISPENSED_QUEUE,
    PHARMACY_EXCHANGE,
    DISPENSED_ROUTING_KEY,
  );
  await channel.prefetch(1);
  await channel.consume(
    DISPENSED_QUEUE,
    (message) => {
      if (!message) {
        void channel.close().catch(() => undefined);
        return;
      }
      void consumeDispensedMessage(message, store, channel, report)
        .then((retry) => {
          if (retry) void channel.close().catch(() => undefined);
        })
        .catch(() => {
          void channel.close().catch(() => undefined);
        });
    },
    { noAck: false },
  );
}
