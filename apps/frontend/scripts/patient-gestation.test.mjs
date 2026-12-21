import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  correctedAgeLabel,
  gestationLabel,
  isPremature,
  prematurityClass,
  validateGestation,
} from '../src/lib/patient-gestation.ts';
import {
  EMPTY_PATIENT_FORM,
  validatePatientForm,
} from '../src/lib/patients.ts';

// The weight is left out when not given, as in a patient whose data predate it.
const g = (weeks, days, grams) => ({
  gestationalWeeksAtBirth: weeks,
  gestationalDaysAtBirth: days,
  ...(grams === undefined ? {} : { birthWeightGrams: grams }),
});
const day = (text) => new Date(`${text}T12:00:00Z`);

test('prematurity is derived: fewer than 37 completed weeks', () => {
  assert.equal(isPremature(g(36, 6)), true);
  assert.equal(isPremature(g(22, 0)), true);
  assert.equal(isPremature(g(37, 0)), false);
  assert.equal(isPremature(g(41, 3)), false);
  assert.equal(isPremature(g(null, null)), false);
});

test('the sheet shows the gestational age, and says so when it is premature', () => {
  assert.equal(gestationLabel(g(32, 4)), '32+4 semanas, prematuro');
  assert.equal(gestationLabel(g(36, 6)), '36+6 semanas, prematuro');
  assert.equal(gestationLabel(g(37, 0)), '37+0 semanas');
  assert.equal(gestationLabel(g(40, 2)), '40+2 semanas');
  assert.equal(gestationLabel(g(null, null)), 'Sin registrar');
});

test('the corrected age is the age minus the weeks missing to 40', () => {
  // Born 2026-01-10 at 32+0: 8 weeks (56 days) early, so "born" 2026-03-07.
  assert.equal(
    correctedAgeLabel('2026-01-10T00:00:00.000Z', g(32, 0), day('2026-06-12')),
    '3 meses y 5 días',
  );
  // The days count: 32+4 is 52 days early, so "born" 2026-03-03.
  assert.equal(
    correctedAgeLabel('2026-01-10T00:00:00.000Z', g(32, 4), day('2026-06-12')),
    '3 meses y 9 días',
  );
});

test('the corrected age is a single day when it is exactly one month', () => {
  assert.equal(
    correctedAgeLabel('2026-01-10T00:00:00.000Z', g(32, 0), day('2026-04-07')),
    '1 mes y 0 días',
  );
  assert.equal(
    correctedAgeLabel('2026-01-10T00:00:00.000Z', g(32, 0), day('2026-04-08')),
    '1 mes y 1 día',
  );
});

test('before the due date the corrected age has not started', () => {
  assert.equal(
    correctedAgeLabel('2026-01-10T00:00:00.000Z', g(32, 0), day('2026-02-01')),
    'Aún antes de la fecha probable de parto',
  );
});

test('no corrected age for a term or unrecorded patient', () => {
  const today = day('2026-06-12');
  assert.equal(
    correctedAgeLabel('2026-01-10T00:00:00.000Z', g(38, 0), today),
    null,
  );
  assert.equal(
    correctedAgeLabel('2026-01-10T00:00:00.000Z', g(null, null), today),
    null,
  );
});

test('S2: the class is the official one, by weeks and birth weight (Tabla III-12)', () => {
  const VERY_LOW = 'VERY_LOW_BIRTH_WEIGHT';
  // Under 32 weeks is very low birth weight whatever the weight.
  for (const grams of [undefined, null, 900, 1499, 1500, 3000])
    assert.equal(prematurityClass(g(31, 6, grams)), VERY_LOW);
  assert.equal(prematurityClass(g(22, 0)), VERY_LOW);
  // 32 to 33+6 weeks and 1500 g or more: moderate. 34 to 36+6: late.
  for (const grams of [undefined, null, 1500, 1501, 2600])
    assert.equal(prematurityClass(g(32, 0, grams)), 'MODERATE');
  assert.equal(prematurityClass(g(33, 6, 2000)), 'MODERATE');
  assert.equal(prematurityClass(g(34, 0, 2000)), 'LATE');
  for (const grams of [undefined, null, 1500, 2600])
    assert.equal(prematurityClass(g(36, 6, grams)), 'LATE');
  // Under 1500 g is very low birth weight at any premature age.
  for (const weeks of [32, 33, 34, 36])
    assert.equal(prematurityClass(g(weeks, 0, 1499)), VERY_LOW);
  // Term, or no gestational age: no class, even under 1500 g.
  assert.equal(prematurityClass(g(37, 0, 1400)), null);
  assert.equal(prematurityClass(g(40, 0)), null);
  assert.equal(prematurityClass(g(null, null, 1400)), null);
  assert.equal(prematurityClass({}), null);
});

test('S3: the correction ends when the CORRECTED age reaches 24 months for very low birth weight', () => {
  // Born 2024-06-12 at 30+0: 70 days early, due 2024-08-21, so 24 corrected
  // months are reached on 2026-08-21 (more than 24 months of chronological age).
  const born = '2024-06-12T00:00:00.000Z';
  assert.equal(
    correctedAgeLabel(born, g(30, 0), day('2026-08-20')),
    '23 meses y 30 días',
  );
  assert.equal(correctedAgeLabel(born, g(30, 0), day('2026-08-21')), null);
  // The same for under 1500 g at a later week: 36+0 at 1400 g.
  assert.equal(
    correctedAgeLabel(
      '2026-01-03T00:00:00.000Z',
      g(36, 0, 1400),
      day('2026-07-31'),
    ),
    '6 meses y 0 días',
  );
});

test('S3: the correction ends at 12 corrected months for a moderate premature', () => {
  // Born 2026-01-10 at 32+0: 56 days early, due 2026-03-07; 12 months on 2027-03-07.
  const born = '2026-01-10T00:00:00.000Z';
  assert.equal(
    correctedAgeLabel(born, g(32, 0), day('2027-03-06')),
    '11 meses y 27 días',
  );
  assert.equal(correctedAgeLabel(born, g(32, 0), day('2027-03-07')), null);
  // 33+6 is still moderate (43 days early, due 2026-02-22), and 31+6 is not:
  // (57 days early, due 2026-03-08) it is still corrected on 2027-03-08.
  assert.equal(
    correctedAgeLabel(born, g(33, 6), day('2027-02-21')),
    '11 meses y 30 días',
  );
  assert.equal(correctedAgeLabel(born, g(33, 6), day('2027-02-22')), null);
  assert.equal(
    correctedAgeLabel(born, g(31, 6), day('2027-03-08')),
    '12 meses y 0 días',
  );
});

test('S3: the correction ends at 6 corrected months for a late premature', () => {
  // Born 2026-01-03 at 36+0: 28 days early, due 2026-01-31; 6 months on 2026-07-31
  // (the month after January 31 ends on the last day of the shorter month).
  const born = '2026-01-03T00:00:00.000Z';
  assert.equal(
    correctedAgeLabel(born, g(36, 0), day('2026-07-30')),
    '5 meses y 30 días',
  );
  assert.equal(correctedAgeLabel(born, g(36, 0), day('2026-07-31')), null);
  // 34+0 is the first late week (42 days early, due 2026-02-21, 6 months on
  // 2026-08-21); 33+6 (due 2026-02-22) is not: it is still corrected on 08-22.
  const other = '2026-01-10T00:00:00.000Z';
  assert.equal(
    correctedAgeLabel(other, g(34, 0), day('2026-08-20')),
    '5 meses y 30 días',
  );
  assert.equal(correctedAgeLabel(other, g(34, 0), day('2026-08-21')), null);
  assert.equal(
    correctedAgeLabel(other, g(33, 6), day('2026-08-22')),
    '6 meses y 0 días',
  );
});

test('S4: the birth weight moves a patient only to the 24-month class, and 1500 g is not very low', () => {
  // Born 2026-01-10 at 33+0: 49 days early, due 2026-02-28.
  const born = '2026-01-10T00:00:00.000Z';
  const afterOneYear = day('2027-03-01');
  assert.equal(correctedAgeLabel(born, g(33, 0), afterOneYear), null);
  assert.equal(correctedAgeLabel(born, g(33, 0, null), afterOneYear), null);
  assert.equal(correctedAgeLabel(born, g(33, 0, 1500), afterOneYear), null);
  assert.equal(correctedAgeLabel(born, g(33, 0, 2900), afterOneYear), null);
  assert.equal(
    correctedAgeLabel(born, g(33, 0, 1499), afterOneYear),
    '12 meses y 1 día',
  );
  assert.equal(
    correctedAgeLabel(born, g(33, 0, 1499), day('2028-02-27')),
    '23 meses y 30 días',
  );
  assert.equal(
    correctedAgeLabel(born, g(33, 0, 1499), day('2028-02-28')),
    null,
  );
});

test('S4: a patient born at term has no corrected age even under 1500 g', () => {
  assert.equal(
    correctedAgeLabel(
      '2026-01-10T00:00:00.000Z',
      g(37, 0, 1400),
      day('2026-02-01'),
    ),
    null,
  );
});

test('a day that does not exist in the target month is clamped, not carried over', () => {
  // Corrected birth 2026-01-31 + 1 month must land on 2026-02-28, not March.
  assert.equal(
    correctedAgeLabel('2025-12-06T00:00:00.000Z', g(32, 0), day('2026-02-27')),
    '0 meses y 27 días',
  );
});

test('today is the day in Chile, not in UTC', () => {
  // 01:30 UTC on 12-20 is still 22:30 on 12-19 in Santiago: same as noon on 12-19.
  assert.equal(
    correctedAgeLabel(
      '2026-09-19T00:00:00.000Z',
      g(32, 4),
      new Date('2026-12-20T01:30:00Z'),
    ),
    correctedAgeLabel('2026-09-19T00:00:00.000Z', g(32, 4), day('2026-12-19')),
  );
  // The 24 corrected months of 2024-06-12 at 30+0 are reached on 2026-08-21.
  // 02:00 UTC on 08-21 is 22:00 on 08-20 in Santiago: not yet; at noon UTC it is.
  assert.notEqual(
    correctedAgeLabel(
      '2024-06-12T00:00:00.000Z',
      g(30, 0),
      new Date('2026-08-21T02:00:00Z'),
    ),
    null,
  );
  assert.equal(
    correctedAgeLabel(
      '2024-06-12T00:00:00.000Z',
      g(30, 0),
      new Date('2026-08-21T12:00:00Z'),
    ),
    null,
  );
});

test('after a corrected birth on the 31st the days run until the month is complete', () => {
  // 36+0 is 28 days early: corrected birth 2027-01-31. The month after it ends
  // on 02-28 and the second one on 03-31, so 03-30 is still one month.
  assert.equal(
    correctedAgeLabel('2027-01-03T00:00:00.000Z', g(36, 0), day('2027-03-30')),
    '1 mes y 30 días',
  );
  assert.equal(
    correctedAgeLabel('2027-01-03T00:00:00.000Z', g(36, 0), day('2027-03-31')),
    '2 meses y 0 días',
  );
});

test('a gestational age without its keys reads as not recorded', () => {
  assert.equal(gestationLabel({}), 'Sin registrar');
  assert.equal(
    correctedAgeLabel('2026-01-10T00:00:00.000Z', {}, day('2026-06-12')),
    null,
  );
});

test('the form sends no gestational age when both are blank', () => {
  assert.deepEqual(validateGestation({}), { input: {}, errors: {} });
  assert.deepEqual(
    validateGestation({
      gestationalWeeksAtBirth: ' ',
      gestationalDaysAtBirth: '',
    }),
    { input: {}, errors: {} },
  );
});

test('the form sends both numbers when both are given', () => {
  assert.deepEqual(
    validateGestation({
      gestationalWeeksAtBirth: '32',
      gestationalDaysAtBirth: '4',
    }),
    {
      input: { gestationalWeeksAtBirth: 32, gestationalDaysAtBirth: 4 },
      errors: {},
    },
  );
  assert.deepEqual(
    validateGestation({
      gestationalWeeksAtBirth: '22',
      gestationalDaysAtBirth: '0',
    }).input,
    { gestationalWeeksAtBirth: 22, gestationalDaysAtBirth: 0 },
  );
});

test('the form asks for the half that is missing', () => {
  assert.deepEqual(
    validateGestation({
      gestationalWeeksAtBirth: '32',
      gestationalDaysAtBirth: '',
    }).errors,
    { gestationalDaysAtBirth: 'Ingresa los días de gestación.' },
  );
  assert.deepEqual(
    validateGestation({
      gestationalWeeksAtBirth: '',
      gestationalDaysAtBirth: '3',
    }).errors,
    { gestationalWeeksAtBirth: 'Ingresa las semanas de gestación.' },
  );
});

test('the form refuses out-of-range and non-integer values', () => {
  for (const [weeks, days, field] of [
    ['21', '0', 'gestationalWeeksAtBirth'],
    ['45', '0', 'gestationalWeeksAtBirth'],
    ['32.5', '0', 'gestationalWeeksAtBirth'],
    ['abc', '0', 'gestationalWeeksAtBirth'],
    ['32', '7', 'gestationalDaysAtBirth'],
    ['32', '-1', 'gestationalDaysAtBirth'],
    ['32', '1.5', 'gestationalDaysAtBirth'],
  ]) {
    const result = validateGestation({
      gestationalWeeksAtBirth: weeks,
      gestationalDaysAtBirth: days,
    });
    assert.ok(result.errors[field], `${weeks}+${days} must fail on ${field}`);
    assert.equal('input' in result, false);
  }
});

test('creating a patient carries the gestational age only when it is filled in', () => {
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
  assert.equal('gestationalWeeksAtBirth' in without.input, false);
  assert.equal('gestationalDaysAtBirth' in without.input, false);

  const given = validatePatientForm({
    ...base,
    gestationalWeeksAtBirth: '32',
    gestationalDaysAtBirth: '4',
  });
  assert.equal(given.ok, true);
  assert.equal(given.input.gestationalWeeksAtBirth, 32);
  assert.equal(given.input.gestationalDaysAtBirth, 4);

  const half = validatePatientForm({ ...base, gestationalWeeksAtBirth: '32' });
  assert.equal(half.ok, false);
  assert.ok(half.errors.gestationalDaysAtBirth);
});
