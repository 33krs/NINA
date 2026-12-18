import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FONASA_TIER_OPTIONS,
  HEALTH_INSURANCE_OPTIONS,
  insuranceLabel,
} from '../src/lib/patient-insurance.ts';
import {
  EMPTY_PATIENT_FORM,
  validatePatientForm,
} from '../src/lib/patients.ts';

const person = {
  ...EMPTY_PATIENT_FORM,
  rut: '31.234.567-6',
  firstName: 'Ada',
  lastName: 'Lovelace',
  dateOfBirth: '1990-01-01',
  sex: 'FEMALE',
};
const body = {
  rut: '31.234.567-6',
  firstName: 'Ada',
  lastName: 'Lovelace',
  dateOfBirth: '1990-01-01',
  sex: 'FEMALE',
};

test('the previsión is one of the five the API accepts, with its label', () => {
  assert.deepEqual(
    HEALTH_INSURANCE_OPTIONS.map((option) => [option.value, option.label]),
    [
      ['FONASA', 'FONASA'],
      ['ISAPRE', 'ISAPRE'],
      ['CAPREDENA', 'CAPREDENA'],
      ['DIPRECA', 'DIPRECA'],
      ['NONE', 'Sin previsión (particular)'],
    ],
  );
  assert.deepEqual(
    FONASA_TIER_OPTIONS.map((option) => [option.value, option.label]),
    [
      ['A', 'Tramo A'],
      ['B', 'Tramo B'],
      ['C', 'Tramo C'],
      ['D', 'Tramo D'],
    ],
  );
});

test('the sheet shows the previsión with the FONASA tier, or that it was never recorded', () => {
  assert.equal(
    insuranceLabel({ healthInsurance: 'FONASA', fonasaTier: 'B' }),
    'FONASA tramo B',
  );
  assert.equal(
    insuranceLabel({ healthInsurance: 'ISAPRE', fonasaTier: null }),
    'ISAPRE',
  );
  assert.equal(
    insuranceLabel({ healthInsurance: 'NONE', fonasaTier: null }),
    'Sin previsión (particular)',
  );
  assert.equal(
    insuranceLabel({ healthInsurance: null, fonasaTier: null }),
    'Sin registrar',
  );
});

test('a FONASA patient sends the previsión and its tier', () => {
  const result = validatePatientForm({
    ...person,
    healthInsurance: 'FONASA',
    fonasaTier: 'C',
  });
  assert.deepEqual(result, {
    ok: true,
    input: { ...body, healthInsurance: 'FONASA', fonasaTier: 'C' },
  });
});

test('any other previsión sends no tier, even one left chosen in the form', () => {
  const result = validatePatientForm({
    ...person,
    healthInsurance: 'ISAPRE',
    fonasaTier: 'C',
  });
  assert.deepEqual(result, {
    ok: true,
    input: { ...body, healthInsurance: 'ISAPRE' },
  });
});

test('the previsión is required, and FONASA needs its tier', () => {
  assert.deepEqual(validatePatientForm(person).errors, {
    healthInsurance: 'Elige la previsión.',
  });
  assert.deepEqual(
    validatePatientForm({ ...person, healthInsurance: 'PRAIS' }).errors,
    { healthInsurance: 'Elige la previsión.' },
  );
  assert.deepEqual(
    validatePatientForm({ ...person, healthInsurance: 'FONASA' }).errors,
    { fonasaTier: 'Elige el tramo de FONASA.' },
  );
  assert.deepEqual(
    validatePatientForm({
      ...person,
      healthInsurance: 'FONASA',
      fonasaTier: 'E',
    }).errors,
    { fonasaTier: 'Elige el tramo de FONASA.' },
  );
});
