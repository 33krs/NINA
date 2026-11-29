import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import {
  SimulationSessionClient,
  SESSION_PATH,
  SessionRequiredError,
  SessionUnavailableError,
  SubmissionUnconfirmedError,
  AccessDeniedError,
} from '../src/lib/simulation-session.ts';

Object.defineProperty(globalThis, 'location', {
  configurable: true,
  value: { origin: 'https://localhost:3001' },
});
Object.defineProperty(globalThis, 'isSecureContext', {
  configurable: true,
  value: true,
});

function locks() {
  let tail = Promise.resolve();
  return {
    request(_name, callback) {
      const next = tail.then(callback);
      tail = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
  };
}
function response(status, body = null) {
  return new globalThis.Response(body, { status });
}

test('uses same-origin cookies and public CSRF marker without retaining credentials', async () => {
  const username = randomBytes(12).toString('hex');
  const password = randomBytes(24).toString('base64url');
  const calls = [];
  const client = new SimulationSessionClient(async (path, options) => {
    calls.push({ path, options });
    return response(204);
  }, locks());
  await client.login(username, password);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/auth/login');
  assert.equal(calls[0].options.credentials, 'same-origin');
  assert.equal(calls[0].options.headers['x-nina-csrf-protection'], '1');
  assert.deepEqual(JSON.parse(calls[0].options.body), { username, password });
  assert.equal(Object.hasOwn(client, 'password'), false);
});

test('serializes requests from tabs so one expired session is renewed only once', async () => {
  let authenticated = false;
  let refreshes = 0;
  const sharedLocks = locks();
  const fetcher = async (path) => {
    if (path === '/auth/refresh') {
      refreshes++;
      authenticated = true;
      return response(204);
    }
    return authenticated ? response(200, '{}') : response(401, '{}');
  };
  const first = new SimulationSessionClient(fetcher, sharedLocks);
  const second = new SimulationSessionClient(fetcher, sharedLocks);
  const [a, b] = await Promise.all([
    first.request(SESSION_PATH.PATIENTS, {}),
    second.request(SESSION_PATH.PATIENTS, {}),
  ]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(refreshes, 1);
});

test('distinguishes a rejected renewal from an uncertain renewal failure', async () => {
  for (const [refresh, expected] of [
    [() => response(401, '{}'), SessionRequiredError],
    [() => response(500, '{}'), SessionUnavailableError],
    [
      () => {
        throw new Error('network');
      },
      SessionUnavailableError,
    ],
  ]) {
    let count = 0;
    const client = new SimulationSessionClient(async (path) => {
      count++;
      return path === '/auth/refresh' ? refresh() : response(401, '{}');
    }, locks());
    await assert.rejects(client.request(SESSION_PATH.PATIENTS, {}), expected);
    assert.equal(count, 2);
  }
});

test('does not repeat an unconfirmed registration or automatically retry refresh', async () => {
  let count = 0;
  const client = new SimulationSessionClient(async () => {
    count++;
    throw new Error('network');
  }, locks());
  await assert.rejects(
    client.request(SESSION_PATH.REGISTER, {}),
    SubmissionUnconfirmedError,
  );
  assert.equal(count, 1);
});

test('fails safely without a cross-tab lock instead of rotating concurrently', async () => {
  let count = 0;
  const client = new SimulationSessionClient(async () => {
    count++;
    return response(200, '{}');
  }, null);
  await assert.rejects(
    client.request(SESSION_PATH.PATIENTS, {}),
    SessionUnavailableError,
  );
  assert.equal(count, 0);
});

test('serializes explicit logout and does not treat a server error as successful', async () => {
  const paths = [];
  const client = new SimulationSessionClient(async (path) => {
    paths.push(path);
    return response(500, '{}');
  }, locks());
  await assert.rejects(client.logout(), SessionUnavailableError);
  assert.deepEqual(paths, ['/auth/logout']);
});

test('does not renew repeatedly when authorization still fails after refresh', async () => {
  let count = 0;
  const client = new SimulationSessionClient(async (path) => {
    count++;
    return response(
      path === '/auth/refresh' ? 204 : 401,
      path === '/auth/refresh' ? null : '{}',
    );
  }, locks());
  await assert.rejects(
    client.request(SESSION_PATH.PATIENTS, {}),
    AccessDeniedError,
  );
  assert.equal(count, 3);
});

test('only accepts the fixed simulation endpoint allowlist', async () => {
  let count = 0;
  const client = new SimulationSessionClient(async () => {
    count++;
    return response(200, '{}');
  }, locks());
  await assert.rejects(client.request('/unexpected', {}), TypeError);
  assert.equal(count, 0);
});

test('preserves unknown status after a registration is retried following a successful refresh', async () => {
  const paths = [];
  const client = new SimulationSessionClient(async (path) => {
    paths.push(path);
    if (paths.length === 1) return response(401, '{}');
    if (path === '/auth/refresh') return response(204);
    throw new Error('network');
  }, locks());
  await assert.rejects(
    client.request(SESSION_PATH.REGISTER, {}),
    SubmissionUnconfirmedError,
  );
  assert.deepEqual(paths, [
    SESSION_PATH.REGISTER,
    '/auth/refresh',
    SESSION_PATH.REGISTER,
  ]);
});

test('waits for an in-flight operation before sending explicit logout', async () => {
  let release;
  let started;
  const ready = new Promise((resolve) => {
    started = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const paths = [];
  const sharedLocks = locks();
  const fetcher = async (path) => {
    paths.push(path);
    if (path === SESSION_PATH.REGISTER) {
      started();
      await gate;
    }
    return response(204);
  };
  const first = new SimulationSessionClient(fetcher, sharedLocks);
  const second = new SimulationSessionClient(fetcher, sharedLocks);
  const registration = first.request(SESSION_PATH.REGISTER, {});
  await ready;
  const logout = second.logout();
  assert.deepEqual(paths, [SESSION_PATH.REGISTER]);
  release();
  await Promise.all([registration, logout]);
  assert.deepEqual(paths, [SESSION_PATH.REGISTER, '/auth/logout']);
});

test('does not send credentials from an insecure page', async () => {
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    'isSecureContext',
  );
  Object.defineProperty(globalThis, 'isSecureContext', {
    configurable: true,
    value: false,
  });
  try {
    let count = 0;
    const client = new SimulationSessionClient(async () => {
      count++;
      return response(204);
    }, locks());
    await assert.rejects(
      client.login(
        randomBytes(12).toString('hex'),
        randomBytes(24).toString('base64url'),
      ),
      SessionUnavailableError,
    );
    assert.equal(count, 0);
  } finally {
    if (previous)
      Object.defineProperty(globalThis, 'isSecureContext', previous);
  }
});

test('does not trust a supplied origin when the actual page is elsewhere', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { origin: 'https://untrusted.test' },
  });
  try {
    let count = 0;
    const client = new SimulationSessionClient(
      async () => {
        count++;
        return response(204);
      },
      locks(),
      'https://localhost:3001',
    );
    await assert.rejects(
      client.login(
        randomBytes(12).toString('hex'),
        randomBytes(24).toString('base64url'),
      ),
      SessionUnavailableError,
    );
    assert.equal(count, 0);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'location', previous);
    else delete globalThis.location;
  }
});

test('uses one unique registration key across session renewal without attaching it to other actions', async () => {
  const calls = [];
  const client = new SimulationSessionClient(async (path, options) => {
    calls.push({ path, headers: options.headers });
    if (calls.length === 1) return response(401, '{}');
    return response(204);
  }, locks());
  await client.request(SESSION_PATH.REGISTER, {});
  await client.request(SESSION_PATH.REGISTER, {});
  assert.match(calls[0].headers['x-nina-idempotency-key'], /^[0-9a-f-]{36}$/);
  assert.equal(
    calls[0].headers['x-nina-idempotency-key'],
    calls[2].headers['x-nina-idempotency-key'],
  );
  assert.notEqual(
    calls[2].headers['x-nina-idempotency-key'],
    calls[3].headers['x-nina-idempotency-key'],
  );
  assert.equal(calls[1].headers['x-nina-idempotency-key'], undefined);
});
