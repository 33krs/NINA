import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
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

// An independent reference for the corrected age (docs/patient-gestational-age.md):
// civil day numbers, a month adder and the class table of Tabla III-12 of the
// Norma Técnica N° 218 written separately from the module under test, so a shared
// slip in month arithmetic or in a cutoff cannot hide.
const g = (weeks, days, grams) => ({
  gestationalWeeksAtBirth: weeks,
  gestationalDaysAtBirth: days,
  ...(grams === undefined ? {} : { birthWeightGrams: grams }),
});
const monthDays = (y, m) =>
  [
    31,
    y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ][m - 1];
const dayNumber = ([y0, m, d]) => {
  const y = y0 - (m <= 2 ? 1 : 0);
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
};
const fromDayNumber = (z0) => {
  const z = z0 + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe -
      Math.floor(doe / 1460) +
      Math.floor(doe / 36524) -
      Math.floor(doe / 146096)) /
      365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  return [yoe + era * 400 + (m <= 2 ? 1 : 0), m, d];
};
const addMonths = ([y, m, d], count) => {
  const total = m - 1 + count;
  const year = y + Math.floor(total / 12);
  const month = (((total % 12) + 12) % 12) + 1;
  return [year, month, Math.min(d, monthDays(year, month))];
};
const period = (start, endNumber) => {
  let months = 0;
  while (dayNumber(addMonths(start, months + 1)) <= endNumber) months += 1;
  return { months, days: endNumber - dayNumber(addMonths(start, months)) };
};
// Corrected months at which the correction ends: under 1500 g or 32 weeks, 24;
// 32 to 33+6 weeks, 12; 34 to 36+6 weeks, 6. Only a premature patient has one.
const correctedUntil = (weeks, grams) => {
  if (weeks === null || weeks >= 37) return null;
  if (weeks < 32 || (typeof grams === 'number' && grams < 1500)) return 24;
  return weeks <= 33 ? 12 : 6;
};
const referenceLabel = (born, [weeks, days, grams], nowNumber) => {
  const until = correctedUntil(weeks, grams);
  if (until === null) return null;
  const due = dayNumber(born) + (280 - (weeks * 7 + days));
  if (nowNumber < due) return 'Aún antes de la fecha probable de parto';
  const age = period(fromDayNumber(due), nowNumber);
  if (age.months >= until) return null;
  return `${age.months} ${age.months === 1 ? 'mes' : 'meses'} y ${age.days} ${age.days === 1 ? 'día' : 'días'}`;
};
const iso = ([y, m, d], time = '00:00:00.000') =>
  `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}T${time}Z`;

test('S4: hand-computed corrected ages, the due date and the end of the correction', () => {
  const at = (day) => new Date(`${day}T12:00:00Z`);
  // 32+4 is 52 days early: born 2026-09-19, "born" 2026-11-10.
  const born = '2026-09-19T00:00:00.000Z';
  assert.equal(
    correctedAgeLabel(born, g(32, 4), at('2026-11-09')),
    'Aún antes de la fecha probable de parto',
  );
  assert.equal(
    correctedAgeLabel(born, g(32, 4), at('2026-11-10')),
    '0 meses y 0 días',
  );
  assert.equal(
    correctedAgeLabel(born, g(32, 4), at('2026-12-10')),
    '1 mes y 0 días',
  );
  assert.equal(
    correctedAgeLabel(born, g(32, 4), at('2026-12-19')),
    '1 mes y 9 días',
  );
  // 36+0 is 28 days early: born 2026-01-03, "born" 2026-01-31 (month-end clamp).
  const clamped = '2026-01-03T00:00:00.000Z';
  assert.equal(
    correctedAgeLabel(clamped, g(36, 0), at('2026-02-28')),
    '1 mes y 0 días',
  );
  assert.equal(
    correctedAgeLabel(clamped, g(36, 0), at('2026-03-31')),
    '2 meses y 0 días',
  );
  // 30+0 is 70 days early: born 2024-12-19, due 2025-02-27. The 24 corrected
  // months of a very low birth weight end on 2027-02-27, not at 24 months of age.
  const twoYears = '2024-12-19T00:00:00.000Z';
  assert.notEqual(
    correctedAgeLabel(twoYears, g(30, 0), at('2027-02-26')),
    null,
  );
  assert.equal(correctedAgeLabel(twoYears, g(30, 0), at('2027-02-27')), null);
  // Due on a leap day (born 2023-12-21 at 30+0 is due 2024-02-29): 24 corrected
  // months are reached on the clamped 2026-02-28.
  const leap = '2023-12-21T00:00:00.000Z';
  assert.notEqual(correctedAgeLabel(leap, g(30, 0), at('2026-02-27')), null);
  assert.equal(correctedAgeLabel(leap, g(30, 0), at('2026-02-28')), null);
  // The same date of birth ends at 12 corrected months from 32+0 (due 2026-03-07
  // for 2026-01-10) and at 6 from 36+0 (due 2026-01-31 for 2026-01-03).
  assert.equal(
    correctedAgeLabel('2026-01-10T00:00:00.000Z', g(32, 0), at('2027-03-07')),
    null,
  );
  assert.equal(
    correctedAgeLabel('2026-01-03T00:00:00.000Z', g(36, 0), at('2026-07-31')),
    null,
  );
  assert.equal(prematurityClass(g(32, 0, 1500)), 'MODERATE');
  // Term (37+0) and unrecorded patients have none.
  assert.equal(correctedAgeLabel(born, g(37, 0), at('2026-12-19')), null);
  assert.equal(correctedAgeLabel(born, g(null, null), at('2026-12-19')), null);
  assert.equal(isPremature(g(36, 6)), true);
  assert.equal(isPremature(g(37, 0)), false);
  assert.equal(gestationLabel(g(37, 0)), '37+0 semanas');
});

test('S4: the corrected age equals an independent reference on every day, at any hour of that day in Chile', () => {
  const births = [
    [2023, 12, 31],
    [2024, 1, 31],
    [2024, 2, 28],
    [2024, 2, 29],
    [2024, 8, 31],
    [2025, 1, 31],
    [2026, 1, 3],
    [2026, 9, 19],
    [2100, 1, 31],
  ];
  // [weeks, days, grams]: every class, both sides of 32, 34 and 37 weeks and of
  // 1500 g, a weight that does not move the class, and none recorded.
  const gestations = [
    [22, 0, null],
    [31, 6, 3000],
    [32, 0, null],
    [32, 4, 1499],
    [33, 6, 1500],
    [34, 0, 2000],
    [36, 0, 1499],
    [36, 6, null],
    [36, 6, 1500],
    [37, 0, 1400],
    [null, null, null],
  ];
  // A day in Chile (UTC-3 or UTC-4) starts at 03:00 or 04:00 UTC and ends
  // before 03:00 or 04:00 UTC of the next day: these instants fall inside it
  // whatever the offset, from its first hour to its last.
  const HOUR = 3_600_000;
  const instantsAfterUtcMidnight = [4 * HOUR, 15 * HOUR, 27 * HOUR - 1];
  const mismatches = [];
  for (const born of births)
    for (const gestation of gestations)
      for (let offset = -3; offset <= 900; offset += 1) {
        const nowNumber = dayNumber(born) + offset;
        for (const after of instantsAfterUtcMidnight) {
          const instant = new Date(
            Date.parse(iso(fromDayNumber(nowNumber))) + after,
          );
          const got = correctedAgeLabel(iso(born), g(...gestation), instant);
          const want = referenceLabel(born, gestation, nowNumber);
          if (got !== want)
            mismatches.push({ born, gestation, nowNumber, instant, got, want });
        }
      }
  assert.deepEqual(mismatches.slice(0, 5), []);
});

test('S4: the corrected age does not depend on the time zone of the process', () => {
  // [born, gestation, the day before the end and the day it ends]: very low
  // birth weight by weeks (24 months, due on a leap day), moderate (12) and late
  // (6) by weeks, and moderate by weeks moved to 24 months by the weight.
  const probe = `
    import { correctedAgeLabel } from ${JSON.stringify(new URL('../src/lib/patient-gestation.ts', import.meta.url).href)};
    const cases = [
      ['2023-12-21', { gestationalWeeksAtBirth: 30, gestationalDaysAtBirth: 0 }, ['2026-02-27', '2026-02-28']],
      ['2026-01-10', { gestationalWeeksAtBirth: 32, gestationalDaysAtBirth: 0 }, ['2027-03-06', '2027-03-07']],
      ['2026-01-03', { gestationalWeeksAtBirth: 36, gestationalDaysAtBirth: 0 }, ['2026-07-30', '2026-07-31']],
      ['2026-01-10', { gestationalWeeksAtBirth: 32, gestationalDaysAtBirth: 0, birthWeightGrams: 1400 }, ['2028-03-06', '2028-03-07']],
    ];
    const out = [];
    for (const [born, gestation, days] of cases)
      for (let hour = 0; hour < 24; hour += 1)
        for (const day of days)
          out.push(correctedAgeLabel(born + 'T00:00:00.000Z', gestation, new Date(day + 'T' + String(hour).padStart(2, '0') + ':30:00.000Z')));
    console.log(JSON.stringify(out));
  `;
  const run = (tz) =>
    execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
      env: { ...process.env, TZ: tz },
      encoding: 'utf8',
      cwd: fileURLToPath(new URL('..', import.meta.url)),
    });
  const utc = run('UTC');
  assert.equal(run('America/Santiago'), utc);
  assert.equal(run('Pacific/Auckland'), utc);
  // The probe must straddle each end, or it proves nothing.
  const labels = JSON.parse(utc);
  assert.equal(labels.length, 4 * 2 * 24);
  assert.ok(labels.includes(null) && labels.some((label) => label !== null));
});

test('S1: the create form refuses anything but whole numbers in range, and sends nothing when blank', () => {
  const refused = (weeks, days) => {
    const result = validateGestation({
      gestationalWeeksAtBirth: weeks,
      gestationalDaysAtBirth: days,
    });
    assert.ok(
      Object.keys(result.errors).length > 0,
      `${JSON.stringify([weeks, days])} must be refused`,
    );
    assert.equal('input' in result, false);
  };
  for (const weeks of [
    '21',
    '45',
    '32.0',
    '+32',
    '1e1',
    ' 3 2',
    '-32',
    '99999999999999999999',
    '３２',
    '0x20',
    'NaN',
    'Infinity',
  ])
    refused(weeks, '0');
  for (const days of ['7', '-1', '0.0', '+0', '1e0', '3 3', '６', 'x'])
    refused('32', days);
  refused('32', '');
  refused('', '3');
  assert.deepEqual(
    validateGestation({
      gestationalWeeksAtBirth: ' 032 ',
      gestationalDaysAtBirth: '04',
    }).input,
    { gestationalWeeksAtBirth: 32, gestationalDaysAtBirth: 4 },
  );
  const form = {
    ...EMPTY_PATIENT_FORM,
    rut: '12.345.678-5',
    firstName: 'Ada',
    lastName: 'Lovelace',
    dateOfBirth: '2026-09-01',
    sex: 'FEMALE',
    healthInsurance: 'NONE',
  };
  for (const blank of [
    {},
    { gestationalWeeksAtBirth: '  ', gestationalDaysAtBirth: '\t' },
  ]) {
    const result = validatePatientForm({ ...form, ...blank });
    assert.equal(result.ok, true);
    assert.equal('gestationalWeeksAtBirth' in result.input, false);
    assert.equal('gestationalDaysAtBirth' in result.input, false);
  }
});
