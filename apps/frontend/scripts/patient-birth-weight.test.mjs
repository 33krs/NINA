import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  birthWeightClass,
  birthWeightLabel,
  validateBirthWeight,
} from '../src/lib/patient-birth-weight.ts';
import {
  EMPTY_PATIENT_FORM,
  validatePatientForm,
} from '../src/lib/patients.ts';

const w = (grams) => ({ birthWeightGrams: grams });

test('the class is derived from the grams: very low, low, usual, macrosomia', () => {
  assert.equal(birthWeightClass(200), 'VERY_LOW');
  assert.equal(birthWeightClass(1499), 'VERY_LOW');
  assert.equal(birthWeightClass(1500), 'LOW');
  assert.equal(birthWeightClass(2499), 'LOW');
  assert.equal(birthWeightClass(2500), 'USUAL');
  assert.equal(birthWeightClass(3999), 'USUAL');
  assert.equal(birthWeightClass(4000), 'MACROSOMIA');
  assert.equal(birthWeightClass(7000), 'MACROSOMIA');
});

test('no class without a recorded weight', () => {
  assert.equal(birthWeightClass(null), null);
  assert.equal(birthWeightClass(undefined), null);
});

test('the sheet shows the weight, and says so when it is out of the usual range', () => {
  assert.equal(birthWeightLabel(w(1200)), '1200 g, muy bajo peso');
  assert.equal(birthWeightLabel(w(2350)), '2350 g, bajo peso');
  assert.equal(birthWeightLabel(w(3250)), '3250 g');
  assert.equal(birthWeightLabel(w(4300)), '4300 g, macrosomía');
  assert.equal(birthWeightLabel(w(null)), 'Sin registrar');
});

test('a patient without the field at all reads "Sin registrar"', () => {
  assert.equal(birthWeightLabel({}), 'Sin registrar');
});

test('the form leaves the weight out when it is blank', () => {
  assert.deepEqual(validateBirthWeight({ birthWeightGrams: '' }), {
    input: {},
    errors: {},
  });
  assert.deepEqual(validateBirthWeight({ birthWeightGrams: '   ' }), {
    input: {},
    errors: {},
  });
  assert.deepEqual(validateBirthWeight({}), { input: {}, errors: {} });
});

test('the form sends the grams as a number, trimmed', () => {
  assert.deepEqual(validateBirthWeight({ birthWeightGrams: ' 3250 ' }), {
    input: { birthWeightGrams: 3250 },
    errors: {},
  });
  assert.deepEqual(validateBirthWeight({ birthWeightGrams: '200' }).input, {
    birthWeightGrams: 200,
  });
  assert.deepEqual(validateBirthWeight({ birthWeightGrams: '7000' }).input, {
    birthWeightGrams: 7000,
  });
});

test('the form refuses what the API refuses', () => {
  for (const text of [
    '199',
    '7001',
    '0',
    '-3250',
    '32.5',
    '3250.5',
    '1e3',
    '3,250',
    'abc',
  ]) {
    const result = validateBirthWeight({ birthWeightGrams: text });
    assert.ok(result.errors.birthWeightGrams, `${text} should be refused`);
    assert.equal('input' in result, false);
  }
});

test('creating a patient carries the birth weight only when it is filled in', () => {
  const base = {
    ...EMPTY_PATIENT_FORM,
    rut: '31.234.567-6',
    firstName: 'Ada',
    lastName: 'Lovelace',
    dateOfBirth: '2026-01-10',
    sex: 'FEMALE',
    healthInsurance: 'NONE',
  };
  const without = validatePatientForm(base);
  assert.equal(without.ok, true);
  assert.equal('birthWeightGrams' in without.input, false);

  const given = validatePatientForm({ ...base, birthWeightGrams: '2350' });
  assert.equal(given.ok, true);
  assert.equal(given.input.birthWeightGrams, 2350);

  const bad = validatePatientForm({ ...base, birthWeightGrams: '50' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.birthWeightGrams);
});

test('the weight and the gestational age are filled in independently', () => {
  const base = {
    ...EMPTY_PATIENT_FORM,
    rut: '31.234.567-6',
    firstName: 'Ada',
    lastName: 'Lovelace',
    dateOfBirth: '2026-01-10',
    sex: 'FEMALE',
    healthInsurance: 'NONE',
  };
  const both = validatePatientForm({
    ...base,
    gestationalWeeksAtBirth: '32',
    gestationalDaysAtBirth: '4',
    birthWeightGrams: '1850',
  });
  assert.equal(both.ok, true);
  assert.equal(both.input.gestationalWeeksAtBirth, 32);
  assert.equal(both.input.birthWeightGrams, 1850);

  const weightOnly = validatePatientForm({ ...base, birthWeightGrams: '1850' });
  assert.equal(weightOnly.ok, true);
  assert.equal('gestationalWeeksAtBirth' in weightOnly.input, false);
});
