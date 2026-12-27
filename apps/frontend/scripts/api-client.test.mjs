import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ApiClient,
  ApiError,
  AccessDeniedError,
  LoginBusyError,
  LoginRejectedError,
  SessionRequiredError,
  SessionUnavailableError,
  SubmissionUnconfirmedError,
} from '../src/lib/api-client.ts';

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
function json(status, body) {
  return new globalThis.Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
function recorder(reply) {
  const calls = [];
  const fetcher = async (path, options) => {
    calls.push({ path, options });
    return reply(path, options, calls.length);
  };
  return { calls, client: new ApiClient(fetcher, locks()) };
}

test('unwraps { data } from a GET without a body or content type', async () => {
  const { calls, client } = recorder(() =>
    json(200, { data: { id: 'p1', firstName: 'Ana' } }),
  );

  assert.deepEqual(await client.get('/patients/p1'), {
    id: 'p1',
    firstName: 'Ana',
  });
  assert.equal(calls.length, 1);
  const { path, options } = calls[0];
  assert.equal(path, '/patients/p1');
  assert.equal(options.method, 'GET');
  assert.equal(options.body, undefined);
  assert.equal(options.headers['content-type'], undefined);
  assert.equal(options.credentials, 'same-origin');
  assert.equal(options.mode, 'same-origin');
  assert.equal(options.redirect, 'error');
  assert.equal(options.cache, 'no-store');
  assert.ok(options.signal instanceof globalThis.AbortSignal);
});

test('returns the items and meta of a paginated list', async () => {
  const meta = { total: 41, page: 3, pageSize: 20 };
  const { client } = recorder(() => json(200, { data: [{ id: 'a' }], meta }));

  assert.deepEqual(await client.getPage('/patients?page=3'), {
    items: [{ id: 'a' }],
    meta,
  });
});

test('sends JSON with the CSRF marker for every mutating method', async () => {
  for (const method of ['post', 'patch', 'put']) {
    const { calls, client } = recorder(() => json(200, { data: { ok: 1 } }));

    assert.deepEqual(await client[method]('/encounters/e1', { a: 1 }), {
      ok: 1,
    });
    const { options } = calls[0];
    assert.equal(options.method, method.toUpperCase());
    assert.equal(options.headers['content-type'], 'application/json');
    assert.equal(options.headers['x-nina-csrf-protection'], '1');
    assert.deepEqual(JSON.parse(options.body), { a: 1 });
  }
  const { calls, client } = recorder(() => json(200, { data: null }));
  assert.equal(await client.delete('/appointments/a1'), null);
  assert.equal(calls[0].options.method, 'DELETE');
  assert.equal(calls[0].options.body, undefined);
});

test('turns the error envelope into an ApiError with its code and details', async () => {
  const details = [{ field: 'vaccineCode', message: 'too long' }];
  const { client } = recorder(() =>
    json(400, {
      error: {
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        details,
      },
    }),
  );

  await assert.rejects(
    client.post('/patients/p1/immunizations', {}),
    (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, 400);
      assert.equal(error.code, 'VALIDATION_FAILED');
      assert.equal(error.message, 'Validation failed');
      assert.deepEqual(error.details, details);
      return true;
    },
  );
});

test('treats a body outside the contract as an unavailable service', async () => {
  for (const reply of [
    () => new globalThis.Response('<html>bad gateway</html>', { status: 502 }),
    () => json(200, { patients: [] }),
    () => json(500, { message: 'no envelope' }),
  ]) {
    const { client } = recorder(reply);
    await assert.rejects(client.get('/patients'), SessionUnavailableError);
  }
});

test('renews an expired session once and retries the request', async () => {
  const { calls, client } = recorder((path, _options, count) => {
    if (path === '/auth/refresh')
      return new globalThis.Response(null, { status: 204 });
    return count === 1 ? json(401, { error: {} }) : json(200, { data: 'ok' });
  });

  assert.equal(await client.get('/patients'), 'ok');
  assert.deepEqual(
    calls.map(({ path, options }) => `${options.method} ${path}`),
    ['GET /patients', 'POST /auth/refresh', 'GET /patients'],
  );
});

test('keeps the renewal outcomes of the session client', async () => {
  for (const [refreshStatus, expected] of [
    [401, SessionRequiredError],
    [500, SessionUnavailableError],
  ]) {
    const { client } = recorder((path) =>
      path === '/auth/refresh'
        ? new globalThis.Response(null, { status: refreshStatus })
        : json(401, { error: {} }),
    );
    await assert.rejects(client.get('/patients'), expected);
  }
  const { client } = recorder((path) =>
    path === '/auth/refresh'
      ? new globalThis.Response(null, { status: 204 })
      : json(401, { error: {} }),
  );
  await assert.rejects(client.get('/patients'), AccessDeniedError);
});

test('reports a lost read as unavailable and a lost write as unconfirmed, without retrying', async () => {
  const lost = () => {
    throw new TypeError('network');
  };
  const read = recorder(lost);
  await assert.rejects(read.client.get('/patients'), SessionUnavailableError);
  assert.equal(read.calls.length, 1);

  const write = recorder(lost);
  await assert.rejects(
    write.client.post('/patients', { firstName: 'Ana' }),
    SubmissionUnconfirmedError,
  );
  assert.equal(write.calls.length, 1);
});

test('only sends requests to a path on the same origin', async () => {
  const { calls, client } = recorder(() => json(200, { data: null }));
  for (const path of [
    'https://evil.test/patients',
    '//evil.test/patients',
    '/\\evil.test',
    'patients',
    '',
  ]) {
    await assert.rejects(client.get(path), TypeError);
  }
  assert.equal(calls.length, 0);
});

test('refuses to send anything from a page that is not the trusted origin', async () => {
  const { calls, client } = recorder(() => json(200, { data: null }));
  const original = globalThis.location;
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: { origin: 'https://evil.test' },
  });
  try {
    await assert.rejects(client.get('/patients'), SessionUnavailableError);
  } finally {
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: original,
    });
  }
  assert.equal(calls.length, 0);
});

// A response whose headers arrive but whose body is cut or never finishes.
function partialBody(status, { fail = false } = {}) {
  return (_path, options) => {
    const body = new globalThis.ReadableStream({
      start(controller) {
        controller.enqueue(new globalThis.TextEncoder().encode('{"data":'));
        if (fail) controller.error(new TypeError('terminated'));
        options.signal.addEventListener('abort', () =>
          controller.error(options.signal.reason),
        );
      },
    });
    return new globalThis.Response(body, { status });
  };
}

test('reports a write whose response body is cut as unconfirmed, and a read as unavailable', async () => {
  const write = recorder(partialBody(201, { fail: true }));
  await assert.rejects(
    write.client.post('/patients', { firstName: 'Ana' }),
    SubmissionUnconfirmedError,
  );
  assert.equal(write.calls.length, 1);

  const read = recorder(partialBody(200, { fail: true }));
  await assert.rejects(read.client.get('/patients'), SessionUnavailableError);
});

test('reports a write answered outside the contract as unconfirmed', async () => {
  for (const reply of [
    () => new globalThis.Response('<html>bad gateway</html>', { status: 502 }),
    () => json(201, { created: true }),
    () => new globalThis.Response('not json', { status: 201 }),
  ]) {
    const { client } = recorder(reply);
    await assert.rejects(
      client.post('/patients', { firstName: 'Ana' }),
      SubmissionUnconfirmedError,
    );
  }
});

test(
  'applies the request deadline to the response body too',
  { timeout: 5_000 },
  async () => {
    const calls = [];
    const stalled = partialBody(200);
    const client = new ApiClient(
      async (path, options) => {
        calls.push(options.signal);
        return stalled(path, options);
      },
      locks(),
      { timeoutMs: 50 },
    );
    const started = Date.now();

    await assert.rejects(client.get('/patients'), SessionUnavailableError);
    assert.ok(Date.now() - started < 2_000);
    assert.equal(calls[0].aborted, true);

    const writer = new ApiClient(partialBody(201), locks(), { timeoutMs: 50 });
    await assert.rejects(
      writer.post('/patients', { firstName: 'Ana' }),
      SubmissionUnconfirmedError,
    );
  },
);

test('refuses pagination metadata that is not three counts', async () => {
  for (const meta of [
    {},
    { total: '41', page: 1, pageSize: 20 },
    { total: 41, page: 0, pageSize: 20 },
    { total: -1, page: 1, pageSize: 20 },
    { total: 41, page: 1, pageSize: 0 },
    { total: 41, page: 1.5, pageSize: 20 },
  ]) {
    const { client } = recorder(() => json(200, { data: [], meta }));
    await assert.rejects(client.getPage('/patients'), SessionUnavailableError);
  }
});

test(
  'renews the session when the 401 answer has a body that is cut or stalls',
  { timeout: 5_000 },
  async () => {
    for (const method of ['get', 'post']) {
      for (const fail of [true, false]) {
        const unauthorized = partialBody(401, { fail });
        const calls = [];
        let attempts = 0;
        const client = new ApiClient(
          async (path, options) => {
            calls.push(`${options.method} ${path}`);
            if (path === '/auth/refresh')
              return new globalThis.Response(null, { status: 204 });
            attempts++;
            return attempts === 1
              ? unauthorized(path, options)
              : json(200, { data: 'ok' });
          },
          locks(),
          { timeoutMs: 50 },
        );

        const result =
          method === 'get'
            ? await client.get('/patients')
            : await client.post('/patients', { firstName: 'Ana' });

        assert.equal(result, 'ok', `${method} fail=${fail}`);
        assert.deepEqual(calls, [
          `${method.toUpperCase()} /patients`,
          'POST /auth/refresh',
          `${method.toUpperCase()} /patients`,
        ]);
      }
    }
  },
);

test('a DELETE answered 204 with no body is a success', async () => {
  const { client } = recorder(
    () => new globalThis.Response(null, { status: 204 }),
  );

  await assert.doesNotReject(client.delete('/waitlist/entry-1'));
});

test('a write other than DELETE answered 204 stays unconfirmed', async () => {
  const { client } = recorder(
    () => new globalThis.Response(null, { status: 204 }),
  );

  await assert.rejects(
    client.post('/waitlist', {}),
    SubmissionUnconfirmedError,
  );
});

test('a sign-in the server is too busy for is not a wrong password', async () => {
  for (const [status, error] of [
    [503, LoginBusyError],
    [401, LoginRejectedError],
    [500, SessionUnavailableError],
  ]) {
    const { client } = recorder(() => json(status, {}));
    await assert.rejects(client.login('ana.perez', '123456'), error);
  }
});
