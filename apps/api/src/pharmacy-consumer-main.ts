/* global __dirname */
import console from 'node:console';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { childEnvironment } from './modules/pharmacy/child-environment';
import { runConsumerChild } from './modules/pharmacy/consumer-supervisor';
import { validateRabbitUrl } from './modules/pharmacy/rabbit-publisher';

async function main(): Promise<void> {
  const rabbitUrl = validateRabbitUrl(process.env.RABBITMQ_URL);
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('Database URL required');
  const controller = new globalThis.AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    while (!controller.signal.aborted) {
      try {
        await runConsumerChild(
          join(__dirname, 'modules/pharmacy/rabbit-consumer-child.js'),
          childEnvironment(process.env, {
            DATABASE_URL: databaseUrl,
            RABBITMQ_URL: rabbitUrl,
          }),
          controller.signal,
          15000,
          () => console.log('PrescriptionDispensed received'),
          () => undefined,
          () => console.error('PrescriptionDispensed rejected'),
        );
      } catch {
        if (!controller.signal.aborted)
          console.error('Consumer unavailable; retrying');
      }
      if (!controller.signal.aborted) {
        await delay(2000, undefined, { signal: controller.signal }).catch(
          (error: unknown) => {
            if (!controller.signal.aborted) throw error;
          },
        );
      }
    }
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

void main().catch(() => {
  console.error('Consumer failed');
  process.exitCode = 1;
});
