import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DIAGNOSIS_SEARCH_MAX_LENGTH,
  MAX_ENCOUNTER_DIAGNOSES,
  addDiagnosis,
  diagnosesPath,
  diagnosesProblem,
  diagnosisInputs,
  diagnosisLabel,
  diagnosisSummary,
  makePrincipal,
  removeDiagnosis,
  sameDiagnoses,
} from '../src/lib/diagnoses.ts';

const I10 = { code: 'I10', name: 'Hipertensión esencial (primaria)' };
const K30 = { code: 'K30', name: 'Dispepsia' };
const E11 = {
  code: 'E11.9',
  name: 'Diabetes mellitus tipo 2, sin complicaciones',
};
const principal = (diagnosis) => ({ ...diagnosis, isPrincipal: true });
const secondary = (diagnosis) => ({ ...diagnosis, isPrincipal: false });

test('the limits match the API', () => {
  assert.equal(MAX_ENCOUNTER_DIAGNOSES, 10);
  assert.equal(DIAGNOSIS_SEARCH_MAX_LENGTH, 100);
});

test('the search path has no query for a blank search and encodes the rest', () => {
  assert.equal(diagnosesPath(''), '/diagnoses');
  assert.equal(diagnosesPath('   '), '/diagnoses');
  assert.equal(diagnosesPath(' diabetes '), '/diagnoses?search=diabetes');
  assert.equal(
    diagnosesPath('dolor & fiebre'),
    '/diagnoses?search=dolor+%26+fiebre',
  );
  assert.equal(
    diagnosesPath('á'.repeat(DIAGNOSIS_SEARCH_MAX_LENGTH + 20)),
    `/diagnoses?search=${encodeURIComponent('á'.repeat(DIAGNOSIS_SEARCH_MAX_LENGTH)).replaceAll('%20', '+')}`,
  );
});

test('a diagnosis reads as its code and its name, or only the code when it has no name', () => {
  assert.equal(diagnosisLabel(I10), 'I10 · Hipertensión esencial (primaria)');
  assert.equal(diagnosisLabel({ code: 'Z99.9', name: '' }), 'Z99.9');
});

test('the first diagnosis added is the principal and the next ones are secondary', () => {
  const one = addDiagnosis([], I10);
  assert.deepEqual(one, [principal(I10)]);
  assert.deepEqual(addDiagnosis(one, K30), [principal(I10), secondary(K30)]);
});

test('a diagnosis that is already in the list is not added twice, and the list never grows past the limit', () => {
  const list = [principal(I10), secondary(K30)];
  assert.deepEqual(addDiagnosis(list, K30), list);
  const codes = [
    'A09',
    'B34.9',
    'D50.9',
    'E03.9',
    'E11.9',
    'E66.9',
    'E78.5',
    'F32.0',
    'F41.9',
    'F51.0',
  ];
  const full = codes.reduce(
    (acc, code) => addDiagnosis(acc, { code, name: code }),
    [],
  );
  assert.equal(full.length, MAX_ENCOUNTER_DIAGNOSES);
  assert.deepEqual(addDiagnosis(full, I10), full);
});

test('adding does not change the list it was given', () => {
  const list = Object.freeze([Object.freeze(principal(I10))]);
  assert.doesNotThrow(() => addDiagnosis(list, K30));
  assert.doesNotThrow(() => removeDiagnosis(list, 'I10'));
  assert.doesNotThrow(() => makePrincipal(list, 'I10'));
});

test('making one principal demotes the previous one', () => {
  const list = [principal(I10), secondary(K30), secondary(E11)];
  assert.deepEqual(makePrincipal(list, 'K30'), [
    secondary(I10),
    principal(K30),
    secondary(E11),
  ]);
  assert.deepEqual(makePrincipal(list, 'Z99.9'), list);
});

test('removing a secondary keeps the principal; removing the principal leaves none chosen', () => {
  const list = [principal(I10), secondary(K30)];
  assert.deepEqual(removeDiagnosis(list, 'K30'), [principal(I10)]);
  // The app does not pick a clinical principal for the user.
  assert.deepEqual(removeDiagnosis(list, 'I10'), [secondary(K30)]);
  assert.deepEqual(removeDiagnosis(list, 'Z99.9'), list);
});

test('a list is fine when it is empty or has exactly one principal, no repeats and at most ten', () => {
  assert.equal(diagnosesProblem([]), null);
  assert.equal(diagnosesProblem([principal(I10), secondary(K30)]), null);
});

test('a list with no principal, two principals or a repeat has a problem told in Spanish', () => {
  assert.equal(
    diagnosesProblem([secondary(I10), secondary(K30)]),
    'Marca cuál es el diagnóstico principal.',
  );
  assert.equal(
    diagnosesProblem([principal(I10), principal(K30)]),
    'Solo un diagnóstico puede ser el principal.',
  );
  assert.equal(
    diagnosesProblem([principal(I10), secondary(I10)]),
    'Un diagnóstico no puede repetirse.',
  );
});

test('more than ten diagnoses is a problem', () => {
  const eleven = Array.from({ length: 11 }, (_, index) => ({
    code: `A${String(index).padStart(2, '0')}`,
    name: 'x',
    isPrincipal: index === 0,
  }));
  assert.equal(
    diagnosesProblem(eleven),
    'Un encuentro admite hasta 10 diagnósticos.',
  );
});

test('the body of a write has only the code and whether it is the principal', () => {
  assert.deepEqual(diagnosisInputs([principal(I10), secondary(K30)]), [
    { code: 'I10', isPrincipal: true },
    { code: 'K30', isPrincipal: false },
  ]);
});

test('two lists are the same when they hold the same codes with the same principal, in any order', () => {
  assert.equal(
    sameDiagnoses(
      [principal(I10), secondary(K30)],
      [secondary(K30), principal(I10)],
    ),
    true,
  );
  assert.equal(sameDiagnoses([], []), true);
  assert.equal(
    sameDiagnoses(
      [principal(I10), secondary(K30)],
      [secondary(I10), principal(K30)],
    ),
    false,
  );
  assert.equal(
    sameDiagnoses([principal(I10)], [principal(I10), secondary(K30)]),
    false,
  );
  // The name is not part of what is written.
  assert.equal(
    sameDiagnoses([principal(I10)], [{ ...principal(I10), name: 'other' }]),
    true,
  );
});

test('the sheet shows each diagnosis on its own line and marks the principal', () => {
  assert.equal(
    diagnosisSummary([principal(I10), secondary(K30)]),
    'I10 · Hipertensión esencial (primaria) (principal)\nK30 · Dispepsia',
  );
  assert.equal(diagnosisSummary([]), '');
});
