import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appointmentStatusLabel,
  encounterStatusLabel,
  formatDateTime,
  formatDay,
  isPatientNotFound,
  pageParams,
  patientAppointmentsPath,
  patientDetailPath,
  patientEncountersPath,
  patientIdFromSearch,
  patientImmunizationsPath,
  patientSheetHref,
  encounterSections,
} from '../src/lib/patient-record.ts';
import { ApiError } from '../src/lib/api-client.ts';

const ID = '7d1c0a52-3f0e-4c1c-9d6f-0f5b1f0a9a11';

test('the sheet of a patient is the patients page with its id in the query', () => {
  assert.equal(patientSheetHref(ID), `/app/patients?id=${ID}`);
  assert.equal(patientSheetHref('a b&c'), '/app/patients?id=a%20b%26c');
});

test('only a UUID in the query opens a sheet', () => {
  assert.equal(patientIdFromSearch(ID), ID);
  assert.equal(patientIdFromSearch(ID.toUpperCase()), ID.toUpperCase());
  for (const value of [
    null,
    '',
    ' ',
    'abc',
    `${ID} `,
    ` ${ID}`,
    `${ID}x`,
    `x${ID}`,
    `../${ID}`,
    '1'.repeat(36),
  ])
    assert.equal(patientIdFromSearch(value), null, String(value));
});

test('a page of a resource is a parameter only after the first', () => {
  assert.deepEqual(pageParams(1), {});
  assert.deepEqual(pageParams(4), { page: 4 });
  for (const page of [0, -1, 2.5, Number.NaN])
    assert.deepEqual(pageParams(page), {}, String(page));
});

test('an id is encoded in the path it is put in', () => {
  assert.equal(patientDetailPath('a b/../c'), '/patients/a%20b%2F..%2Fc');
});

test('the paths of the patient and its pages', () => {
  assert.equal(patientDetailPath(ID), `/patients/${ID}`);
  assert.equal(patientEncountersPath(ID, {}), `/patients/${ID}/encounters`);
  assert.equal(
    patientEncountersPath(ID, { page: 2 }),
    `/patients/${ID}/encounters?page=2`,
  );
  assert.equal(
    patientImmunizationsPath(ID, {}),
    `/patients/${ID}/immunizations`,
  );
  assert.equal(
    patientImmunizationsPath(ID, { page: 3 }),
    `/patients/${ID}/immunizations?page=3`,
  );
});

test('a day is written day-month-year from its first ten characters, with no time zone', () => {
  assert.equal(formatDay('1990-01-01T00:00:00.000Z'), '01-01-1990');
  assert.equal(formatDay('2026-01-05'), '05-01-2026');
  assert.equal(formatDay('2026-12-31T23:59:59.999Z'), '31-12-2026');
});

test('a day that cannot be read is shown as it came', () => {
  for (const value of ['', 'ayer', '2026/01/05', '26-01-05', 'el 2026-01-05'])
    assert.equal(formatDay(value), value);
});

test('an instant is written in Chile time, with summer and winter offsets', () => {
  assert.equal(formatDateTime('2026-12-13T17:30:00.000Z'), '13-12-2026 14:30');
  assert.equal(formatDateTime('2026-07-13T17:30:00.000Z'), '13-07-2026 13:30');
});

test('midnight in Chile is 00:00 and not 24:00', () => {
  assert.equal(formatDateTime('2026-12-13T03:00:00.000Z'), '13-12-2026 00:00');
  assert.equal(formatDateTime('2026-12-13T03:30:00.000Z'), '13-12-2026 00:30');
});

test('an instant that cannot be read is shown as it came', () => {
  for (const value of ['', 'ayer', '2026-13-45T00:00:00Z'])
    assert.equal(formatDateTime(value), value);
});

test('each encounter status has a Spanish label and an unknown one is kept', () => {
  assert.equal(encounterStatusLabel('SCHEDULED'), 'Programado');
  assert.equal(encounterStatusLabel('IN_PROGRESS'), 'En curso');
  assert.equal(encounterStatusLabel('COMPLETED'), 'Completado');
  assert.equal(encounterStatusLabel('CANCELLED'), 'Cancelado');
  assert.equal(encounterStatusLabel('SOMETHING_NEW'), 'SOMETHING_NEW');
  // Names every object inherits are not statuses.
  for (const inherited of ['constructor', 'toString', '__proto__'])
    assert.equal(encounterStatusLabel(inherited), inherited);
});

test('the symptoms and SOAP sections of an encounter are the ones that have text, in order', () => {
  assert.deepEqual(
    encounterSections({
      symptoms: 'Fiebre',
      soapSubjective: 'Dolor',
      soapObjective: null,
      soapAssessment: '   ',
      soapPlan: 'Control',
    }),
    [
      { key: 'symptoms', label: 'Síntomas', text: 'Fiebre' },
      { key: 'soapSubjective', label: 'Subjetivo', text: 'Dolor' },
      { key: 'soapPlan', label: 'Plan', text: 'Control' },
    ],
  );
  assert.deepEqual(
    encounterSections({
      symptoms: 'x',
      soapSubjective: 's',
      soapObjective: 'o',
      soapAssessment: 'a',
      soapPlan: 'p',
    }).map((section) => section.label),
    ['Síntomas', 'Subjetivo', 'Objetivo', 'Evaluación', 'Plan'],
  );
  assert.deepEqual(
    encounterSections({
      symptoms: null,
      soapSubjective: null,
      soapObjective: null,
      soapAssessment: null,
      soapPlan: null,
    }),
    [],
  );
});

test('the text of a SOAP section is shown as written, not trimmed', () => {
  const [section] = encounterSections({
    symptoms: null,
    soapSubjective: '  Dolor\n  al masticar ',
    soapObjective: null,
    soapAssessment: null,
    soapPlan: null,
  });
  assert.equal(section.text, '  Dolor\n  al masticar ');
});

test('only a 404 PATIENT_NOT_FOUND means the patient does not exist', () => {
  const failure = (statusCode, code) =>
    new ApiError({ statusCode, code, message: 'x' });
  assert.equal(isPatientNotFound(failure(404, 'PATIENT_NOT_FOUND')), true);
  assert.equal(isPatientNotFound(failure(404, 'NOT_FOUND')), false);
  assert.equal(isPatientNotFound(failure(500, 'PATIENT_NOT_FOUND')), false);
  assert.equal(isPatientNotFound(new Error('PATIENT_NOT_FOUND')), false);
  assert.equal(isPatientNotFound(undefined), false);
});

test('the appointments of a patient are read from their own path and pages', () => {
  assert.equal(patientAppointmentsPath(ID, {}), `/patients/${ID}/appointments`);
  assert.equal(
    patientAppointmentsPath(ID, { page: 2 }),
    `/patients/${ID}/appointments?page=2`,
  );
});

test('each appointment status has a Spanish label and an unknown one is kept', () => {
  assert.equal(appointmentStatusLabel('PENDING'), 'Pendiente');
  assert.equal(appointmentStatusLabel('CONFIRMED'), 'Confirmada');
  assert.equal(appointmentStatusLabel('CANCELLED'), 'Cancelada');
  assert.equal(appointmentStatusLabel('NEW'), 'NEW');
  assert.equal(appointmentStatusLabel('toString'), 'toString');
});
