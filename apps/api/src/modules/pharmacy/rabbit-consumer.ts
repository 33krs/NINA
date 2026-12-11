import type { Channel } from 'amqplib';
import {
  consumeDispensedMessage,
  type ConsumerStore,
} from './dispensed-consumer';
import { DISPENSED_QUEUE } from './rabbit-publisher';

export async function configureRabbitConsumer(
  channel: Channel,
  store: ConsumerStore,
  report: () => void,
): Promise<void> {
  await channel.assertQueue(DISPENSED_QUEUE, { durable: true });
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
