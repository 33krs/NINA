import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  alertLabel,
  asksHeadCircumference,
  calculatedBmi,
  emptyVitalSignsForm,
  patientVitalSignsPath,
  readingSummary,
  saveVitalSignsFailureMessage,
  vitalSignsInput,
} from '../src/lib/vital-signs.ts';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';

const ENCOUNTER = '7d1c0a52-3f0e-4c1c-9d6f-0f5b1f0a9a11';
const form = (values) => ({ ...emptyVitalSignsForm(), ...values });

test('an empty form asks for at least one sign', () => {
  assert.deepEqual(vitalSignsInput(emptyVitalSignsForm()), {
    ok: false,
    errors: { form: 'Ingresa al menos un signo vital.' },
  });
});

test('sends only the signs written, as numbers, with a comma or a point', () => {
  assert.deepEqual(
    vitalSignsInput(
      form({
        weightKg: ' 70,25 ',
        heightCm: '175.5',
        systolicMmHg: '120',
        diastolicMmHg: '80',
        temperatureC: '36,6',
        temperatureSite: 'AXILLARY',
      }),
    ),
    {
      ok: true,
      input: {
        weightKg: 70.25,
        heightCm: 175.5,
        systolicMmHg: 120,
        diastolicMmHg: 80,
        temperatureC: 36.6,
        temperatureSite: 'AXILLARY',
      },
    },
  );
});

test('links the reading to an encounter when one is given', () => {
  assert.deepEqual(vitalSignsInput(form({ heartRateBpm: '72' }), ENCOUNTER), {
    ok: true,
    input: { heartRateBpm: 72, encounterId: ENCOUNTER },
  });
});

test('refuses text, decimals where an integer goes, and values out of range', () => {
  const result = vitalSignsInput(
    form({
      weightKg: 'setenta',
      heartRateBpm: '72.5',
      oxygenSaturationPct: '101',
      temperatureC: '36.55',
      temperatureSite: 'ORAL',
    }),
  );
  assert.deepEqual(result, {
    ok: false,
    errors: {
      weightKg: 'Ingresa un número.',
      heartRateBpm: 'Ingresa un número entero.',
      oxygenSaturationPct: 'Debe estar entre 50 y 100 %.',
      temperatureC: 'Usa como máximo 1 decimal.',
    },
  });
});

test('asks for both halves of the blood pressure, systolic above diastolic', () => {
  assert.deepEqual(vitalSignsInput(form({ systolicMmHg: '120' })), {
    ok: false,
    errors: { diastolicMmHg: 'Ingresa también la presión diastólica.' },
  });
  assert.deepEqual(vitalSignsInput(form({ diastolicMmHg: '80' })), {
    ok: false,
    errors: { systolicMmHg: 'Ingresa también la presión sistólica.' },
  });
  assert.deepEqual(
    vitalSignsInput(form({ systolicMmHg: '80', diastolicMmHg: '90' })),
    {
      ok: false,
      errors: {
        systolicMmHg: 'La sistólica debe ser mayor que la diastólica.',
      },
    },
  );
});

test('a temperature and its site go together', () => {
  assert.deepEqual(vitalSignsInput(form({ temperatureC: '36.5' })), {
    ok: false,
    errors: { temperatureSite: 'Elige dónde se tomó la temperatura.' },
  });
  assert.deepEqual(
    vitalSignsInput(form({ heartRateBpm: '70', temperatureSite: 'RECTAL' })),
    {
      ok: false,
      errors: { temperatureC: 'Ingresa la temperatura.' },
    },
  );
});

test('summarizes a reading with its units, leaving out what was not measured', () => {
  assert.deepEqual(
    readingSummary({
      weightKg: 70.25,
      heightCm: 175.5,
      systolicMmHg: 120,
      diastolicMmHg: 80,
      heartRateBpm: 72,
      respiratoryRatePerMin: null,
      temperatureC: 36.6,
      temperatureSite: 'AXILLARY',
      oxygenSaturationPct: 98,
      capillaryGlucoseMgDl: null,
      bmi: 22.8,
      waistCm: null,
      headCircumferenceCm: null,
      painScale: 0,
    }),
    [
      'PA 120/80 mmHg',
      'FC 72 lpm',
      'T° 36,6 °C (axilar)',
      'SatO₂ 98 %',
      'Peso 70,25 kg',
      'Talla 175,5 cm',
      'IMC 22,8',
      'Dolor 0/10',
    ],
  );
});

test('the head circumference is checked and summarized like any sign', () => {
  assert.deepEqual(
    vitalSignsInput(form({ headCircumferenceCm: '40,5' })).input,
    { headCircumferenceCm: 40.5 },
  );
  assert.deepEqual(
    vitalSignsInput(form({ headCircumferenceCm: '19' })).errors,
    { headCircumferenceCm: 'Debe estar entre 20 y 65 cm.' },
  );
  const reading = Object.fromEntries(
    [...Object.keys(emptyVitalSignsForm()), 'bmi'].map((key) => [key, null]),
  );
  assert.deepEqual(
    readingSummary({
      ...reading,
      heightCm: 62,
      headCircumferenceCm: 40.5,
    }),
    ['Talla 62 cm', 'Perímetro craneano 40,5 cm'],
  );
});

test('the head circumference is asked for under three years of age', () => {
  const today = '2026-12-28';
  assert.equal(asksHeadCircumference('2026-12-01', today), true);
  assert.equal(asksHeadCircumference('2023-12-29', today), true);
  assert.equal(asksHeadCircumference('2023-12-28', today), false);
  assert.equal(asksHeadCircumference('1990-08-15', today), false);
  assert.equal(asksHeadCircumference('', today), false);
});

test('works out the BMI of the weight and height being written', () => {
  const bmi = (weightKg, heightCm) =>
    calculatedBmi(form({ weightKg, heightCm }));
  assert.equal(bmi('70', '175'), 22.9);
  assert.equal(bmi(' 70,25 ', '175.5'), 22.8);
  assert.equal(bmi('70', ''), null);
  assert.equal(bmi('', '175'), null);
  // A value the form would refuse gives none.
  assert.equal(bmi('400', '175'), null);
  assert.equal(bmi('70', '1,75'), null);
});

test('names every alert in Spanish and keeps an unknown code as it came', () => {
  assert.equal(alertLabel('HIGH_BLOOD_PRESSURE'), 'Presión alta');
  assert.equal(alertLabel('LOW_OXYGEN_SATURATION'), 'Saturación baja');
  assert.equal(alertLabel('SOMETHING_NEW'), 'SOMETHING_NEW');
});

test('the path of a page of readings', () => {
  assert.equal(
    patientVitalSignsPath(ENCOUNTER, {}),
    `/patients/${ENCOUNTER}/vital-signs`,
  );
  assert.equal(
    patientVitalSignsPath(ENCOUNTER, { page: 2 }),
    `/patients/${ENCOUNTER}/vital-signs?page=2`,
  );
});

test('tells why a save failed', () => {
  const api = (statusCode, code) =>
    new ApiError({ statusCode, code, message: 'x' });
  assert.equal(
    saveVitalSignsFailureMessage(api(409, 'ENCOUNTER_COMPLETED')),
    'El encuentro está completado: ya no admite signos vitales.',
  );
  assert.equal(
    saveVitalSignsFailureMessage(api(404, 'ENCOUNTER_NOT_FOUND')),
    'No se encontró el encuentro.',
  );
  assert.equal(
    saveVitalSignsFailureMessage(api(400, 'VALIDATION_FAILED')),
    'Revisa los valores e inténtalo de nuevo.',
  );
  assert.equal(
    saveVitalSignsFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si la lectura quedó guardada. Revisa la lista antes de intentarlo de nuevo.',
  );
  assert.equal(
    saveVitalSignsFailureMessage(new Error('boom')),
    'No se pudieron guardar los signos vitales. Inténtalo de nuevo.',
  );
});

test('a pain of 0 is a measured sign, and an empty one is not recorded', () => {
  assert.deepEqual(vitalSignsInput(form({ painScale: '0' })), {
    ok: true,
    input: { painScale: 0 },
  });
  assert.deepEqual(
    vitalSignsInput(form({ painScale: '', waistCm: '92,5' })).input,
    { waistCm: 92.5 },
  );
  assert.deepEqual(
    vitalSignsInput(form({ painScale: '11', waistCm: '39' })).errors,
    {
      painScale: 'Debe estar entre 0 y 10.',
      waistCm: 'Debe estar entre 40 y 200 cm.',
    },
  );
});
