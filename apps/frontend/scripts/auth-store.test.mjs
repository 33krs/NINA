import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createAuthStore } from '../src/stores/auth-store.ts';
import { usePatientStore } from '../src/stores/patient-store.ts';
import {
  AccessDeniedError,
  LoginRejectedError,
  SessionRequiredError,
  SessionUnavailableError,
} from '../src/lib/api-client.ts';

const ACCOUNT = {
  id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
  username: 'student',
  role: 'STUDENT',
};
const PATIENT = '0f8fad5b-d9cb-469f-a165-70867728950e';

function fakeClient({ me = async () => ACCOUNT, login, logout } = {}) {
  const calls = [];
  const client = {
    async get(path) {
      calls.push(`get ${path}`);
      return me();
    },
    async login(username, password) {
      calls.push(`login ${username} ${password}`);
      if (login) await login();
    },
    async logout() {
      calls.push('logout');
      if (logout) await logout();
    },
  };
  return { calls, store: createAuthStore(() => client) };
}

beforeEach(() => {
  usePatientStore.getState().selectPatient(PATIENT);
});

test('starts unknown and restores the signed-in account from /auth/me', async () => {
  const { calls, store } = fakeClient();
  assert.equal(store.getState().status, 'unknown');
  assert.equal(store.getState().account, null);

  await store.getState().restore();

  assert.deepEqual(calls, ['get /auth/me']);
  assert.equal(store.getState().status, 'signed-in');
  assert.deepEqual(store.getState().account, ACCOUNT);
});

test('keeps only the id, username and role of the account', async () => {
  const { store } = fakeClient({
    me: async () => ({ ...ACCOUNT, authVersion: 3, sessionId: 'x' }),
  });

  await store.getState().restore();

  assert.deepEqual(store.getState().account, ACCOUNT);
});

test('is signed out, with no active patient, when the session is gone', async () => {
  for (const error of [new SessionRequiredError(), new AccessDeniedError()]) {
    usePatientStore.getState().selectPatient(PATIENT);
    const { store } = fakeClient({
      me: async () => {
        throw error;
      },
    });

    await store.getState().restore();

    assert.equal(store.getState().status, 'signed-out');
    assert.equal(store.getState().account, null);
    assert.equal(usePatientStore.getState().activePatientId, null);
  }
});

test('keeps its state and reports an unreachable or malformed answer', async () => {
  for (const me of [
    async () => {
      throw new SessionUnavailableError();
    },
    async () => ({ ...ACCOUNT, role: 'ROOT' }),
    async () => ({ id: ACCOUNT.id, role: 'ADMIN' }),
    async () => null,
  ]) {
    const { store } = fakeClient({ me });

    await assert.rejects(store.getState().restore(), SessionUnavailableError);
    assert.equal(store.getState().status, 'unknown');
    assert.equal(store.getState().account, null);
  }
});

test('signs in, then loads the account, starting with no active patient', async () => {
  const { calls, store } = fakeClient();

  await store.getState().login('student', 'secret');

  assert.deepEqual(calls, ['login student secret', 'get /auth/me']);
  assert.equal(store.getState().status, 'signed-in');
  assert.deepEqual(store.getState().account, ACCOUNT);
  assert.equal(usePatientStore.getState().activePatientId, null);
});

test('passes a rejected login on without asking for the account', async () => {
  const { calls, store } = fakeClient({
    login: async () => {
      throw new LoginRejectedError();
    },
  });

  await assert.rejects(
    store.getState().login('student', 'bad'),
    LoginRejectedError,
  );
  assert.deepEqual(calls, ['login student bad']);
  assert.equal(store.getState().status, 'unknown');
});

test('signs out and forgets the account and the active patient', async () => {
  const { calls, store } = fakeClient();
  await store.getState().restore();
  usePatientStore.getState().selectPatient(PATIENT);

  await store.getState().logout();

  assert.deepEqual(calls, ['get /auth/me', 'logout']);
  assert.equal(store.getState().status, 'signed-out');
  assert.equal(store.getState().account, null);
  assert.equal(usePatientStore.getState().activePatientId, null);
});

test('stays signed in after an unconfirmed logout, but drops the active patient', async () => {
  const { store } = fakeClient({
    logout: async () => {
      throw new SessionUnavailableError();
    },
  });
  await store.getState().restore();
  usePatientStore.getState().selectPatient(PATIENT);

  await assert.rejects(store.getState().logout(), SessionUnavailableError);
  assert.equal(store.getState().status, 'signed-in');
  assert.deepEqual(store.getState().account, ACCOUNT);
  assert.equal(usePatientStore.getState().activePatientId, null);
});
