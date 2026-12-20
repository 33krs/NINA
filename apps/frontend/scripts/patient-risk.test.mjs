import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  patientRiskPath,
  riskFailureMessage,
  riskSummary,
} from '../src/lib/patient-risk.ts';

const HYPERTENSION = {
  code: 'I10',
  name: 'Hipertensión esencial (primaria)',
};
const DIABETES = {
  code: 'E11.9',
  name: 'Diabetes mellitus tipo 2, sin complicaciones',
};
const ASTHMA = { code: 'J45.9', name: 'Asma, no especificada' };

test('the risk is read from the route of the patient', () => {
  assert.equal(patientRiskPath('abc-123'), '/patients/abc-123/risk');
});

test('G0 says there are no active chronic conditions', () => {
  assert.equal(
    riskSummary({ level: 'G0', conditions: [] }),
    'Riesgo G0 · Sin condiciones crónicas activas',
  );
});

test('G1 names its one condition, in the singular', () => {
  assert.equal(
    riskSummary({ level: 'G1', conditions: [HYPERTENSION] }),
    'Riesgo G1 · 1 condición crónica activa: Hipertensión esencial (primaria)',
  );
});

test('G2 names its two conditions, in the plural', () => {
  assert.equal(
    riskSummary({ level: 'G2', conditions: [DIABETES, HYPERTENSION] }),
    'Riesgo G2 · 2 condiciones crónicas activas: Diabetes mellitus tipo 2, sin complicaciones, Hipertensión esencial (primaria)',
  );
});

test('G3 says three or more and names every condition', () => {
  assert.equal(
    riskSummary({
      level: 'G3',
      conditions: [DIABETES, HYPERTENSION, ASTHMA],
    }),
    'Riesgo G3 · 3 o más condiciones crónicas activas: Diabetes mellitus tipo 2, sin complicaciones, Hipertensión esencial (primaria), Asma, no especificada',
  );
  assert.match(
    riskSummary({
      level: 'G3',
      conditions: [DIABETES, HYPERTENSION, ASTHMA, { code: 'I50.9', name: '' }],
    }),
    /^Riesgo G3 · 3 o más condiciones crónicas activas: .*I50\.9$/,
  );
});

test('a condition whose name is empty is shown by its code', () => {
  assert.equal(
    riskSummary({ level: 'G1', conditions: [{ code: 'I10', name: '' }] }),
    'Riesgo G1 · 1 condición crónica activa: I10',
  );
});

test('a failed read says so, in Spanish', () => {
  assert.equal(riskFailureMessage(), 'No se pudo cargar el riesgo.');
});
