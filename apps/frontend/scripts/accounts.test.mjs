import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  accountPasswordPath,
  accountsPath,
  createAccountFailureMessage,
  managesAccounts,
  setPasswordFailureMessage,
  setsPasswords,
  validateAccountForm,
} from '../src/lib/accounts.ts';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';

test('only administrators and instructors manage accounts', () => {
  assert.deepEqual(
    ['ADMIN', 'INSTRUCTOR', 'STUDENT', undefined].map(managesAccounts),
    [true, true, false, false],
  );
});

test('the account list asks for a page only after the first', () => {
  assert.equal(accountsPath(1), '/accounts');
  assert.equal(accountsPath(3), '/accounts?page=3');
});

test('a user name is sent in lower case with the password untouched', () => {
  assert.deepEqual(
    validateAccountForm({ username: ' Ana.Perez ', password: ' 1234 ' }),
    { ok: true, input: { username: 'ana.perez', password: ' 1234 ' } },
  );
});

test('a user name or password the API would refuse is told by its field', () => {
  for (const username of ['', 'ab', 'ana perez', 'añá', '.ana', 'a'.repeat(33)])
    assert.deepEqual(
      Object.keys(validateAccountForm({ username, password: '123456' }).errors),
      ['username'],
      username,
    );
  for (const password of ['', '12345', '1'.repeat(129)])
    assert.deepEqual(
      Object.keys(validateAccountForm({ username: 'ana', password }).errors),
      ['password'],
      password,
    );
});

test('a refused account tells why', () => {
  const api = (code, statusCode) =>
    new ApiError({ code, statusCode, message: 'x' });
  assert.equal(
    createAccountFailureMessage(api('ACCOUNT_USERNAME_TAKEN', 409)),
    'Ese usuario ya existe.',
  );
  assert.match(
    createAccountFailureMessage(api('VALIDATION_FAILED', 400)),
    /Revisa los datos/,
  );
  assert.match(
    createAccountFailureMessage(new SubmissionUnconfirmedError()),
    /Revisa la lista/,
  );
  assert.match(createAccountFailureMessage(new Error()), /No se pudo crear/);
});

test('only an administrator sets passwords, one account at a time', () => {
  assert.deepEqual(
    ['ADMIN', 'INSTRUCTOR', 'STUDENT', undefined].map(setsPasswords),
    [true, false, false, false],
  );
  assert.equal(accountPasswordPath('a b'), '/accounts/a%20b/password');
});

test('a refused password change tells why', () => {
  const api = (code, statusCode) =>
    new ApiError({ code, statusCode, message: 'x' });
  assert.match(
    setPasswordFailureMessage(api('ACCOUNT_NOT_FOUND', 404)),
    /ya no se puede cambiar/,
  );
  assert.match(
    setPasswordFailureMessage(api('VALIDATION_FAILED', 400)),
    /Revisa los datos/,
  );
  assert.match(
    setPasswordFailureMessage(new SubmissionUnconfirmedError()),
    /No se pudo confirmar/,
  );
  assert.match(setPasswordFailureMessage(new Error()), /No se pudo cambiar/);
});
