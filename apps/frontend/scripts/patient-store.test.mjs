import { test } from 'node:test';
import assert from 'node:assert/strict';

// Every page of the app is a full load, so each import stands for one.
const load = async (visit) =>
  (await import(`../src/stores/patient-store.ts?visit=${visit}`))
    .usePatientStore;

test('the active patient outlives a page load in its tab, by id only, until cleared', async () => {
  const kept = new Map();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => kept.set(key, value),
      removeItem: (key) => kept.delete(key),
    },
  });

  const first = await load(1);
  assert.equal(first.getState().activePatientId, null);
  first.getState().selectPatient('patient-1');
  assert.deepEqual(
    [...kept.values()].map((value) => JSON.parse(value).state),
    [{ activePatientId: 'patient-1' }],
  );

  const second = await load(2);
  assert.equal(second.getState().activePatientId, 'patient-1');
  second.getState().clearPatient();
  assert.ok(![...kept.values()].join().includes('patient-1'));

  assert.equal((await load(3)).getState().activePatientId, null);
});
