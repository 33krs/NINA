import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queryKeys } from '../src/lib/query-keys.ts';
import { createQueryClient } from '../src/lib/query-client.ts';
import {
  AccessDeniedError,
  ApiError,
  SessionRequiredError,
  SessionUnavailableError,
  SubmissionUnconfirmedError,
} from '../src/lib/api-client.ts';
import { usePatientStore } from '../src/stores/patient-store.ts';

const PATIENT = '0f8fad5b-d9cb-469f-a165-70867728950e';

function startsWith(key, prefix) {
  return prefix.every((part, index) => Object.is(key[index], part));
}

test('nests every patient resource under the patient detail key', () => {
  const detail = queryKeys.patients.detail(PATIENT);
  for (const key of [
    queryKeys.encounters.forPatient(PATIENT, { page: 1 }),
    queryKeys.odontogram.current(PATIENT),
    queryKeys.odontogram.history(PATIENT, { limit: 20 }),
    queryKeys.immunizations.forPatient(PATIENT, { page: 2 }),
    queryKeys.appointments.forPatient(PATIENT, { page: 3 }),
  ]) {
    assert.ok(startsWith(key, detail), JSON.stringify(key));
    assert.ok(key.length > detail.length);
  }
  assert.ok(
    startsWith(
      queryKeys.odontogram.history(PATIENT, {}),
      queryKeys.odontogram.current(PATIENT),
    ),
  );
});

test("keeps the pages of a patient's appointments apart", () => {
  assert.notDeepEqual(
    queryKeys.appointments.forPatient(PATIENT, { page: 1 }),
    queryKeys.appointments.forPatient(PATIENT, { page: 2 }),
  );
  assert.notDeepEqual(
    queryKeys.appointments.forPatient(PATIENT, { page: 1 }),
    queryKeys.encounters.forPatient(PATIENT, { page: 1 }),
  );
});

test('groups lists under their own prefix, apart from any patient', () => {
  const list = queryKeys.patients.list({ search: 'ana', page: 1 });
  assert.ok(startsWith(list, queryKeys.patients.lists()));
  assert.ok(startsWith(list, queryKeys.patients.all));
  assert.ok(
    startsWith(queryKeys.patients.detail(PATIENT), queryKeys.patients.all),
  );
  assert.ok(
    !startsWith(queryKeys.patients.detail(PATIENT), queryKeys.patients.lists()),
  );
  assert.ok(
    startsWith(
      queryKeys.appointments.range({ from: 'a', to: 'b' }),
      queryKeys.appointments.all,
    ),
  );
  assert.deepEqual(
    queryKeys.patients.list({ page: 1 }),
    queryKeys.patients.list({ page: 1 }),
  );
});

test('retries a read only while the API is unreachable, at most twice', () => {
  const { queries } = createQueryClient().getDefaultOptions();
  const unavailable = new SessionUnavailableError();
  assert.equal(queries.retry(0, unavailable), true);
  assert.equal(queries.retry(1, unavailable), true);
  assert.equal(queries.retry(2, unavailable), false);
  for (const error of [
    new ApiError({ statusCode: 404, code: 'PATIENT_NOT_FOUND', message: 'x' }),
    new SessionRequiredError(),
    new AccessDeniedError(),
    new SubmissionUnconfirmedError(),
    new TypeError('bug'),
  ]) {
    assert.equal(queries.retry(0, error), false, error.constructor.name);
  }
});

test('never retries a write', () => {
  const { mutations } = createQueryClient().getDefaultOptions();
  assert.equal(mutations.retry, false);
});

test('keeps only the active patient id, which can be changed and cleared', () => {
  usePatientStore.getState().clearPatient();
  assert.equal(usePatientStore.getState().activePatientId, null);

  usePatientStore.getState().selectPatient(PATIENT);
  assert.equal(usePatientStore.getState().activePatientId, PATIENT);

  usePatientStore.getState().clearPatient();
  assert.equal(usePatientStore.getState().activePatientId, null);
  assert.deepEqual(Object.keys(usePatientStore.getState()).sort(), [
    'activePatientId',
    'clearPatient',
    'selectPatient',
  ]);
});

test("refreshes every page of a patient's encounters and nothing else", async () => {
  const client = createQueryClient();
  const keys = {
    first: queryKeys.encounters.forPatient(PATIENT, {}),
    second: queryKeys.encounters.forPatient(PATIENT, { page: 2 }),
    other: queryKeys.encounters.forPatient('another-patient', {}),
    appointments: queryKeys.appointments.forPatient(PATIENT, {}),
    immunizations: queryKeys.immunizations.forPatient(PATIENT, {}),
    detail: queryKeys.patients.detail(PATIENT),
  };
  for (const key of Object.values(keys)) client.setQueryData(key, []);

  await client.invalidateQueries({
    queryKey: queryKeys.encounters.all(PATIENT),
  });

  const invalidated = (key) => client.getQueryState(key).isInvalidated;
  assert.equal(invalidated(keys.first), true);
  assert.equal(invalidated(keys.second), true);
  for (const name of ['other', 'appointments', 'immunizations', 'detail'])
    assert.equal(invalidated(keys[name]), false, name);
});

test("refreshes every page of a patient's appointments and nothing else", async () => {
  const client = createQueryClient();
  const keys = {
    first: queryKeys.appointments.forPatient(PATIENT, {}),
    second: queryKeys.appointments.forPatient(PATIENT, { page: 2 }),
    other: queryKeys.appointments.forPatient('another-patient', {}),
    encounters: queryKeys.encounters.forPatient(PATIENT, {}),
    immunizations: queryKeys.immunizations.forPatient(PATIENT, {}),
    detail: queryKeys.patients.detail(PATIENT),
    calendar: queryKeys.appointments.range({ from: 'a', to: 'b' }),
  };
  for (const key of Object.values(keys)) client.setQueryData(key, []);

  await client.invalidateQueries({
    queryKey: queryKeys.appointments.ofPatient(PATIENT),
  });

  const invalidated = (key) => client.getQueryState(key).isInvalidated;
  assert.equal(invalidated(keys.first), true);
  assert.equal(invalidated(keys.second), true);
  for (const name of [
    'other',
    'encounters',
    'immunizations',
    'detail',
    'calendar',
  ])
    assert.equal(invalidated(keys[name]), false, name);
});
