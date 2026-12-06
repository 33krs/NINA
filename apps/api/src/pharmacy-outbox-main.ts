import { setTimeout as delay } from 'node:timers/promises';
import process from 'node:process';
import console from 'node:console';
import { PrismaClient } from '@prisma/client';
import { dispatchPendingOutbox } from './modules/pharmacy/outbox-publisher';
import { runOutboxWorker } from './modules/pharmacy/outbox-worker';
import { validateRabbitUrl } from './modules/pharmacy/rabbit-publisher';
import { IsolatedRabbitPublisher } from './modules/pharmacy/isolated-rabbit-publisher';

async function main(): Promise<void> {
  const url = validateRabbitUrl(process.env.RABBITMQ_URL);
  const db = new PrismaClient();
  const controller = new globalThis.AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await db.$connect();
    const publisher = new IsolatedRabbitPublisher(url);
    await runOutboxWorker({
      dispatch: () => dispatchPendingOutbox(db, publisher),
      wait: () =>
        delay(2000, undefined, { signal: controller.signal }).catch(
          (error: unknown) => {
            if (!controller.signal.aborted) throw error;
          },
        ),
      report: () => console.error('Outbox delivery failed; retrying'),
      signal: controller.signal,
    });
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await db.$disconnect();
  }
}

void main().catch(() => {
  console.error('Outbox publisher failed');
  process.exitCode = 1;
});
