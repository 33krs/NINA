/* global __dirname */
import { describe, expect, it } from '@jest/globals';
import { resolve } from 'node:path';
import { runConsumerChild } from './consumer-supervisor';

const fixture = resolve(
  __dirname,
  '../../../scripts/fixtures/outbox-consumer-child.cjs',
);

describe('runConsumerChild', () => {
  it('terminates a child that never becomes ready', async () => {
    const controller = new globalThis.AbortController();
    await expect(
      runConsumerChild(
        fixture,
        { DATABASE_URL: 'hang', RABBITMQ_URL: 'synthetic' },
        controller.signal,
        200,
      ),
    ).rejects.toThrow('Consumer startup timed out');
  });

  it('terminates a ready child on shutdown', async () => {
    const controller = new globalThis.AbortController();
    let ready!: () => void;
    const started = new Promise<void>((resolveReady) => {
      ready = resolveReady;
    });
    const pending = runConsumerChild(
      fixture,
      { DATABASE_URL: 'ready', RABBITMQ_URL: 'synthetic' },
      controller.signal,
      2000,
      () => undefined,
      ready,
    );
    await started;
    controller.abort();
    await expect(pending).resolves.toBeUndefined();
  });
});
