import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DevTools } from './browser-devtools.mjs';

class FakeSocket extends globalThis.EventTarget {
  send() {}
}

test('rejects outstanding commands when the browser connection closes', async () => {
  const socket = new FakeSocket();
  const client = new DevTools(socket, 200);
  const pending = client.call('Runtime.evaluate');
  socket.dispatchEvent(new globalThis.Event('close'));
  await assert.rejects(pending, /closed/i);
  await assert.rejects(client.call('Runtime.evaluate'), /closed/i);
});

test('bounds a command that receives no response', async () => {
  const client = new DevTools(new FakeSocket(), 25);
  await assert.rejects(client.call('Runtime.evaluate'), /timed out/i);
});

test('rejects all pending calls when the connection errors', async () => {
  const socket = new FakeSocket();
  const client = new DevTools(socket, 200);
  const pending = [client.call('One'), client.call('Two')];
  socket.dispatchEvent(new globalThis.Event('error'));
  const results = await Promise.allSettled(pending);
  assert.deepEqual(
    results.map((result) => result.status),
    ['rejected', 'rejected'],
  );
  assert.equal(client.pending.size, 0);
});

test('reports only allowlisted browser exception classes', async () => {
  for (const [name, expected] of [
    ['TypeError', 'TypeError'],
    ['secret-token', 'UnknownError'],
  ]) {
    const socket = new FakeSocket();
    const client = new DevTools(socket, 200);
    const pending = client.evaluate('session', 'secret expression');
    socket.dispatchEvent(
      new globalThis.MessageEvent('message', {
        data: JSON.stringify({
          id: 1,
          result: {
            exceptionDetails: {
              exception: {
                className: name,
                description: 'secret-patient-data',
              },
            },
          },
        }),
      }),
    );
    await assert.rejects(
      pending,
      (error) =>
        error.message === 'Browser interaction failed' &&
        error.browserExceptionClass === expected,
    );
  }
});
