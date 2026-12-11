/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { resolve } from 'node:path';
import { IsolatedRabbitPublisher } from './isolated-rabbit-publisher';

const fixture = resolve(
  __dirname,
  '../../../scripts/fixtures/outbox-publisher-child.cjs',
);
const event = { id: 'event-id', prescriptionId: 'prescription-id' };

describe('IsolatedRabbitPublisher', () => {
  it('accepts only a successful child exit', async () => {
    await expect(
      new IsolatedRabbitPublisher('success', fixture, 2000).publish(event),
    ).resolves.toBeUndefined();
    await expect(
      new IsolatedRabbitPublisher('failure', fixture, 2000).publish(event),
    ).rejects.toThrow('RabbitMQ publication failed');
    await expect(
      new IsolatedRabbitPublisher('no-confirm', fixture, 2000).publish(event),
    ).rejects.toThrow('RabbitMQ publication failed');
  });

  it('terminates an unresponsive child before rejecting', async () => {
    await expect(
      new IsolatedRabbitPublisher('hang', fixture, 200).publish(event),
    ).rejects.toThrow('RabbitMQ publication timed out');
  });

  it('forwards TLS trust settings without other parent variables', async () => {
    await expect(
      new IsolatedRabbitPublisher('tls-environment', fixture, 2000, {
        SSL_CERT_DIR: '/trusted/certs',
        UNRELATED_SECRET: 'secret',
      }).publish(event),
    ).resolves.toBeUndefined();
  });

  it('preserves confirmation when cleanup stalls', async () => {
    await expect(
      new IsolatedRabbitPublisher('confirmed-hang', fixture, 2000).publish(
        event,
      ),
    ).resolves.toBeUndefined();
  });
});
