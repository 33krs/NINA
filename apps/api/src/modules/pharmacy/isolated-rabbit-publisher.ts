/* global __dirname */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { childEnvironment } from './child-environment';
import type { DispensedEvent, EventPublisher } from './outbox-publisher';

/** A disposable process bounds AMQP setup, confirmation, and cleanup together. */
export class IsolatedRabbitPublisher implements EventPublisher {
  constructor(
    private readonly url: string,
    private readonly childPath = join(__dirname, 'rabbit-publisher-child.js'),
    private readonly timeoutMs = 10000,
    private readonly environment: Readonly<
      Record<string, string | undefined>
    > = process.env,
  ) {}

  publish(event: DispensedEvent): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [this.childPath], {
        env: childEnvironment(this.environment, { RABBITMQ_URL: this.url }),
        stdio: ['pipe', 'ignore', 'ignore', 'ipc'],
      });
      let timedOut = false;
      let confirmed = false;
      let timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, this.timeoutMs);
      child.on('message', (value: unknown) => {
        if (value !== 'confirmed' || confirmed) return;
        confirmed = true;
        clearTimeout(timer);
        timer = setTimeout(() => child.kill('SIGKILL'), 1000);
      });
      child.once('error', () => undefined);
      child.stdin?.on('error', () => {
        child.kill('SIGKILL');
      });
      child.once('close', () => {
        clearTimeout(timer);
        if (confirmed) resolve();
        else if (timedOut) reject(new Error('RabbitMQ publication timed out'));
        else reject(new Error('RabbitMQ publication failed'));
      });
      if (child.stdin) child.stdin.end(JSON.stringify(event));
      else {
        child.kill('SIGKILL');
      }
    });
  }
}
