import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  gesFailureMessage,
  gesNote,
  gesProblemOf,
  patientGesPath,
} from '../src/lib/ges.ts';

const HYPERTENSION = {
  code: 'I10',
  name: 'Hipertensión esencial (primaria)',
  gesProblem:
    'Hipertensión arterial primaria o esencial en personas de 15 años y más',
};
const DIABETES = {
  code: 'E11.9',
  name: 'Diabetes mellitus tipo 2, sin complicaciones',
  gesProblem: 'Diabetes mellitus tipo 2',
};

test('the guarantees are read from the route of the patient', () => {
  assert.equal(patientGesPath('abc-123'), '/patients/abc-123/ges');
});

test('the GES problem of a code is looked up in the guarantees of the patient', () => {
  const guarantees = [DIABETES, HYPERTENSION];

  assert.equal(
    gesProblemOf(guarantees, 'I10'),
    'Hipertensión arterial primaria o esencial en personas de 15 años y más',
  );
  assert.equal(gesProblemOf(guarantees, 'E11.9'), 'Diabetes mellitus tipo 2');
});

test('a code with no guarantee, or no guarantees at all, has no GES problem', () => {
  assert.equal(gesProblemOf([DIABETES], 'I10'), null);
  assert.equal(gesProblemOf([], 'I10'), null);
  assert.equal(gesProblemOf(undefined, 'I10'), null);
});

test('the note names the GES problem, in Spanish', () => {
  assert.equal(
    gesNote('Diabetes mellitus tipo 2'),
    'Garantía GES: Diabetes mellitus tipo 2',
  );
});

test('a failed read says so, in Spanish', () => {
  assert.equal(gesFailureMessage(), 'No se pudieron cargar las garantías GES.');
});
