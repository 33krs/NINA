/* global __dirname */
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import type { DispensedEvent, EventPublisher } from './outbox-publisher';

/** A disposable process bounds AMQP setup, confirmation, and cleanup together. */
export class IsolatedRabbitPublisher implements EventPublisher {
  constructor(
    private readonly url: string,
    private readonly childPath = join(__dirname, 'rabbit-publisher-child.js'),
    private readonly timeoutMs = 10000,
  ) {}

  publish(event: DispensedEvent): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [this.childPath], {
        env: { RABBITMQ_URL: this.url },
        stdio: ['pipe', 'ignore', 'ignore'],
      });
      let failed = false;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, this.timeoutMs);
      child.once('error', () => {
        failed = true;
      });
      child.stdin.on('error', () => {
        failed = true;
        child.kill('SIGKILL');
      });
      child.once('close', (code, signal) => {
        clearTimeout(timer);
        if (timedOut) reject(new Error('RabbitMQ publication timed out'));
        else if (failed || signal || code !== 0)
          reject(new Error('RabbitMQ publication failed'));
        else resolve();
      });
      child.stdin.end(JSON.stringify(event));
    });
  }
}
