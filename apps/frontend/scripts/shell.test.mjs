import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QueryClient } from '@tanstack/react-query';
import { NAV_ITEMS, visibleNavItems } from '../src/lib/navigation.ts';
import {
  LOGOUT_UNCONFIRMED_MESSAGE,
  bindQueryCleanup,
  loginMessage,
  recheckSession,
  shellView,
  signIn,
} from '../src/lib/session-shell.ts';
import { createAuthStore } from '../src/stores/auth-store.ts';
import {
  AccessDeniedError,
  LoginBusyError,
  LoginRateLimitedError,
  LoginRejectedError,
  SessionRequiredError,
  SessionUnavailableError,
} from '../src/lib/api-client.ts';

const ACCOUNT = {
  id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  username: 'student',
  role: 'STUDENT',
};
const PATIENT_KEY = ['patients', '0f8fad5b-d9cb-469f-a165-70867728950e'];

test('every role sees the clinical pages, and only who manages accounts sees them', () => {
  const clinical = [
    { href: '/app/patients', label: 'Pacientes' },
    { href: '/app/agenda', label: 'Agenda' },
    { href: '/app/pharmacy', label: 'Farmacia' },
  ];
  const accounts = { href: '/app/accounts', label: 'Cuentas' };
  for (const [role, pages] of [
    ['ADMIN', [...clinical, accounts]],
    ['INSTRUCTOR', [...clinical, accounts]],
    ['STUDENT', clinical],
  ]) {
    assert.deepEqual(
      visibleNavItems(role).map(({ href, label }) => ({ href, label })),
      pages,
    );
  }
  for (const { href } of NAV_ITEMS) assert.match(href, /^\/app\/[a-z]+$/);
});

test('an item is shown only to the roles it names', () => {
  const items = [
    { href: '/app/a', label: 'A', roles: ['ADMIN', 'INSTRUCTOR'] },
    { href: '/app/b', label: 'B', roles: ['ADMIN'] },
  ];
  assert.deepEqual(
    visibleNavItems('ADMIN', items).map((item) => item.label),
    ['A', 'B'],
  );
  assert.deepEqual(
    visibleNavItems('INSTRUCTOR', items).map((item) => item.label),
    ['A'],
  );
  assert.deepEqual(visibleNavItems('STUDENT', items), []);
});

test('no role, or a role nobody named, sees no navigation', () => {
  assert.deepEqual(visibleNavItems(null), []);
  assert.deepEqual(visibleNavItems(undefined), []);
  assert.deepEqual(visibleNavItems('GUEST'), []);
});

test('the shell shows the application only to a confirmed signed-in account', () => {
  assert.equal(shellView('unknown', false), 'loading');
  assert.equal(shellView('unknown', true), 'unavailable');
  assert.equal(shellView('signed-out', false), 'login');
  assert.equal(shellView('signed-out', true), 'login');
  assert.equal(shellView('signed-in', false), 'app');
  for (const status of [undefined, null, '', 'admin', 'signed_in'])
    assert.notEqual(shellView(status, false), 'app', String(status));
});

test('a login failure is explained without revealing which part was wrong', () => {
  assert.equal(
    loginMessage(new LoginRejectedError()),
    'Usuario o contraseña incorrectos.',
  );
  assert.equal(
    loginMessage(new LoginRateLimitedError()),
    'Demasiados intentos. Espera antes de volver a intentarlo.',
  );
  for (const error of [
    new SessionUnavailableError(),
    new Error('boom'),
    undefined,
  ])
    assert.equal(
      loginMessage(error),
      'No se pudo iniciar sesión. Revisa la conexión.',
    );
});

function signedInSession({ me, logout } = {}) {
  const client = {
    get: async () => (me ? me() : ACCOUNT),
    login: async () => {},
    logout: async () => {
      if (logout) await logout();
    },
  };
  const store = createAuthStore(() => client);
  const queries = new QueryClient();
  queries.setQueryData(PATIENT_KEY, { name: 'Previous account data' });
  return { store, queries };
}

test('a confirmed logout clears the server data of the previous account', async () => {
  const { store, queries } = signedInSession();
  bindQueryCleanup(store, queries);
  await store.getState().restore();
  assert.ok(queries.getQueryData(PATIENT_KEY));

  await store.getState().logout();

  assert.equal(store.getState().status, 'signed-out');
  assert.equal(queries.getQueryData(PATIENT_KEY), undefined);
  assert.equal(queries.getQueryCache().getAll().length, 0);
});

test('an unconfirmed logout keeps the data, because the session may still be valid', async () => {
  const { store, queries } = signedInSession({
    logout: async () => {
      throw new SessionUnavailableError();
    },
  });
  bindQueryCleanup(store, queries);
  await store.getState().restore();

  await assert.rejects(
    () => store.getState().logout(),
    SessionUnavailableError,
  );

  assert.equal(store.getState().status, 'signed-in');
  assert.ok(queries.getQueryData(PATIENT_KEY));
});

test('an expired session clears the data too, whatever signed the account out', async () => {
  for (const expired of [new SessionRequiredError(), new AccessDeniedError()]) {
    let answer = async () => ACCOUNT;
    const { store, queries } = signedInSession({ me: () => answer() });
    bindQueryCleanup(store, queries);
    await store.getState().restore();
    answer = async () => {
      throw expired;
    };

    await store.getState().restore();

    assert.equal(store.getState().status, 'signed-out');
    assert.equal(queries.getQueryData(PATIENT_KEY), undefined);
  }
});

test('an unreachable API does not clear the data of a signed-in account', async () => {
  let answer = async () => ACCOUNT;
  const { store, queries } = signedInSession({ me: () => answer() });
  bindQueryCleanup(store, queries);
  await store.getState().restore();
  answer = async () => {
    throw new SessionUnavailableError();
  };

  await assert.rejects(
    () => store.getState().restore(),
    SessionUnavailableError,
  );

  assert.equal(store.getState().status, 'signed-in');
  assert.ok(queries.getQueryData(PATIENT_KEY));
});

test('the cleanup stops when it is unbound', async () => {
  const { store, queries } = signedInSession();
  const unbind = bindQueryCleanup(store, queries);
  await store.getState().restore();
  unbind();

  await store.getState().logout();

  assert.ok(queries.getQueryData(PATIENT_KEY));
});

function signingIn({ me, login } = {}) {
  const calls = [];
  const client = {
    get: async () => (me ? me() : ACCOUNT),
    login: async (username, password) => {
      calls.push([username, password]);
      if (login) await login();
    },
    logout: async () => {},
  };
  return { calls, store: createAuthStore(() => client) };
}

test('signing in sends the credentials and answers nothing to say on success', async () => {
  const { calls, store } = signingIn();

  assert.equal(await signIn(store, 'student', 'a secret'), null);

  assert.deepEqual(calls, [['student', 'a secret']]);
  assert.equal(store.getState().status, 'signed-in');
});

test('a refused login answers its message and signs nobody in', async () => {
  for (const [error, message] of [
    [
      new LoginBusyError(),
      'El servidor está ocupado. Espera unos segundos y vuelve a intentarlo.',
    ],
    [new LoginRejectedError(), 'Usuario o contraseña incorrectos.'],
    [
      new LoginRateLimitedError(),
      'Demasiados intentos. Espera antes de volver a intentarlo.',
    ],
  ]) {
    const { store } = signingIn({
      login: async () => {
        throw error;
      },
    });
    assert.deepEqual(await signIn(store, 'student', 'wrong'), {
      message,
      canRecheck: false,
    });
    assert.notEqual(store.getState().status, 'signed-in');
  }
});

test('a login the API accepts but /auth/me then refuses is not a sign-in', async () => {
  for (const refusal of [new AccessDeniedError(), new SessionRequiredError()]) {
    const { store } = signingIn({
      me: async () => {
        throw refusal;
      },
    });
    assert.deepEqual(await signIn(store, 'student', 'a secret'), {
      message: 'No se pudo iniciar sesión. Revisa la conexión.',
      canRecheck: false,
    });
    assert.equal(store.getState().status, 'signed-out');
  }
});

test('a login that may have created the session offers to check it, not to repeat the password', async () => {
  const lost = new SessionUnavailableError();
  for (const options of [
    {
      me: async () => {
        throw lost;
      },
    },
    {
      login: async () => {
        throw lost;
      },
    },
  ]) {
    const { store } = signingIn(options);

    assert.deepEqual(await signIn(store, 'student', 'a secret'), {
      message: 'No se pudo iniciar sesión. Revisa la conexión.',
      canRecheck: true,
    });
    assert.notEqual(store.getState().status, 'signed-in');
  }
});

test('checking the session after an accepted login signs in without sending the password again', async () => {
  let lookups = 0;
  const { calls, store } = signingIn({
    me: async () => {
      if (++lookups === 1) throw new SessionUnavailableError();
      return ACCOUNT;
    },
  });
  assert.equal((await signIn(store, 'student', 'a secret')).canRecheck, true);

  assert.equal(await recheckSession(store), null);

  assert.equal(store.getState().status, 'signed-in');
  assert.deepEqual(calls, [['student', 'a secret']]);
});

test('checking the session says so when there is none or the API is unreachable', async () => {
  const none = signingIn({
    me: async () => {
      throw new SessionRequiredError();
    },
  });
  assert.deepEqual(await recheckSession(none.store), {
    message: 'No hay una sesión iniciada. Ingresa con tu usuario y contraseña.',
    canRecheck: false,
  });
  assert.equal(none.store.getState().status, 'signed-out');

  const down = signingIn({
    me: async () => {
      throw new SessionUnavailableError();
    },
  });
  assert.deepEqual(await recheckSession(down.store), {
    message: 'No se pudo comprobar la sesión. Revisa la conexión.',
    canRecheck: true,
  });
  assert.notEqual(down.store.getState().status, 'signed-in');
});

test('the unconfirmed logout message does not claim the session ended', () => {
  assert.match(LOGOUT_UNCONFIRMED_MESSAGE, /No se pudo confirmar/);
});
