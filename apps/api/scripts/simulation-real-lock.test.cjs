const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createClient } = require('redis');
const {
  RELEASE_LOCK,
} = require('../dist/modules/appointments/appointment-lock.service.js');
const { startLockServer } = require('./simulation-real-lock.cjs');

async function withClient(run) {
  const server = await startLockServer();
  const client = createClient({
    url: server.url,
    disableOfflineQueue: true,
    socket: { connectTimeout: 1500, reconnectStrategy: false },
  });
  client.on('error', () => undefined);
  await client.connect();
  try {
    await run(client, server);
  } finally {
    client.destroy();
    await server.close();
  }
}

const acquire = (client, key, owner, ttl = 10000) =>
  client.set(key, owner, { NX: true, PX: ttl });
const release = (client, key, owner) =>
  client.eval(RELEASE_LOCK, { keys: [key], arguments: [owner] });

test('the first acquisition wins and the second one is refused', async () => {
  await withClient(async (client) => {
    assert.equal(await acquire(client, 'slot', 'a'), 'OK');
    assert.equal(await acquire(client, 'slot', 'b'), null);
    assert.equal(await acquire(client, 'other', 'b'), 'OK');
  });
});

test('a lease that expired can be acquired again', async () => {
  await withClient(async (client) => {
    assert.equal(await acquire(client, 'slot', 'a', 30), 'OK');
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(await acquire(client, 'slot', 'b'), 'OK');
  });
});

test('only the owner releases a lease, with the script the service uses', async () => {
  await withClient(async (client) => {
    assert.equal(await acquire(client, 'slot', 'a'), 'OK');
    assert.equal(await release(client, 'slot', 'b'), 0);
    assert.equal(await acquire(client, 'slot', 'c'), null);
    assert.equal(await release(client, 'slot', 'a'), 1);
    assert.equal(await acquire(client, 'slot', 'c'), 'OK');
  });
});

test('anything else is refused instead of being pretended', async () => {
  await withClient(async (client) => {
    await assert.rejects(client.sendCommand(['FLUSHALL']), /unsupported/i);
    await assert.rejects(
      client.eval('return 1', { keys: ['slot'], arguments: [] }),
      /unsupported script/i,
    );
  });
});

test('closing the server ends the connections', async () => {
  const server = await startLockServer();
  const client = createClient({
    url: server.url,
    disableOfflineQueue: true,
    socket: { connectTimeout: 1500, reconnectStrategy: false },
  });
  client.on('error', () => undefined);
  await client.connect();
  await server.close();
  await assert.rejects(client.set('slot', 'a'));
  client.destroy();
});
