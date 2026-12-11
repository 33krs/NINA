/* global __dirname */
import { describe, expect, it, jest } from '@jest/globals';
import { resolve } from 'node:path';
import { setTimeout } from 'node:timers';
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

  it('rejects when a ready child stops unexpectedly so the caller reconnects', async () => {
    const controller = new globalThis.AbortController();
    const ready = jest.fn();
    await expect(
      runConsumerChild(
        fixture,
        { DATABASE_URL: 'stopped', RABBITMQ_URL: 'synthetic' },
        controller.signal,
        2000,
        () => undefined,
        ready,
      ),
    ).rejects.toThrow('Consumer stopped');
    expect(ready).toHaveBeenCalledTimes(1);
  });

  it('reports events the consumer child rejected', async () => {
    const controller = new globalThis.AbortController();
    const processed = jest.fn();
    let rejected!: () => void;
    const reported = new Promise<void>((resolveRejected) => {
      rejected = resolveRejected;
    });
    const pending = runConsumerChild(
      fixture,
      { DATABASE_URL: 'rejected', RABBITMQ_URL: 'synthetic' },
      controller.signal,
      2000,
      processed,
      () => undefined,
      rejected,
    );
    await reported;
    controller.abort();
    await expect(pending).resolves.toBeUndefined();
    expect(processed).not.toHaveBeenCalled();
  });

  it('keeps supervising when the rejection report fails', async () => {
    const controller = new globalThis.AbortController();
    let ready!: () => void;
    const started = new Promise<void>((resolveReady) => {
      ready = resolveReady;
    });
    const pending = runConsumerChild(
      fixture,
      { DATABASE_URL: 'rejected', RABBITMQ_URL: 'synthetic' },
      controller.signal,
      2000,
      () => undefined,
      ready,
      () => {
        throw new Error('logging unavailable');
      },
    );
    await started;
    await new Promise((resolve) => setTimeout(resolve, 50));
    controller.abort();
    await expect(pending).resolves.toBeUndefined();
  });
});
