import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';
import {
  PASSIVE_PATIENT_NOTICE,
  PASSIVE_REFUSAL_MESSAGE,
  PATIENT_STATUS_FILTERS,
  canRecordFor,
  changeStatusFailureMessage,
  isPassiveRefusal,
  patientStatusLabel,
  patientStatusPath,
} from '../src/lib/patient-status.ts';
import { patientListParams, patientsPath } from '../src/lib/patients.ts';
import { saveVitalSignsFailureMessage } from '../src/lib/vital-signs.ts';
import { saveHealthControlFailureMessage } from '../src/lib/health-controls.ts';
import { saveEncounterFailureMessage } from '../src/lib/encounter-form.ts';
import { saveFailureMessage } from '../src/lib/odontogram.ts';
import { reserveFailureMessage } from '../src/lib/agenda.ts';

const refusal = () =>
  new ApiError({
    statusCode: 409,
    code: 'PATIENT_PASSIVE',
    message: 'The patient is passive',
  });

test('a list asks for active patients unless told otherwise, and says so only when it differs', () => {
  // ACTIVE is the API default: the request stays as it was.
  assert.deepEqual(patientListParams('ana', 1, 'ACTIVE'), { search: 'ana' });
  assert.deepEqual(patientListParams('ana', 1), { search: 'ana' });
  assert.deepEqual(patientListParams('', 1, 'PASSIVE'), { status: 'PASSIVE' });
  assert.deepEqual(patientListParams('ana', 2, 'ALL'), {
    search: 'ana',
    page: 2,
    status: 'ALL',
  });
});

test('the list path carries the status after the search and the page', () => {
  assert.equal(patientsPath({}), '/patients');
  assert.equal(patientsPath({ status: 'PASSIVE' }), '/patients?status=PASSIVE');
  assert.equal(
    patientsPath({ search: 'ana', page: 2, status: 'ALL' }),
    '/patients?search=ana&page=2&status=ALL',
  );
});

test('the status filter offers the three values the API accepts, active first', () => {
  assert.deepEqual(
    PATIENT_STATUS_FILTERS.map((option) => option.value),
    ['ACTIVE', 'PASSIVE', 'ALL'],
  );
  assert.deepEqual(
    PATIENT_STATUS_FILTERS.map((option) => option.label),
    ['Activos', 'Pasivos', 'Todos'],
  );
});

test('a status has its Spanish name', () => {
  assert.equal(patientStatusLabel('ACTIVE'), 'Activo');
  assert.equal(patientStatusLabel('PASSIVE'), 'Pasivo');
});

test('only an active patient takes new records', () => {
  assert.equal(canRecordFor({ status: 'ACTIVE' }), true);
  assert.equal(canRecordFor({ status: 'PASSIVE' }), false);
});

test('the notice for a passive record says it is read-only and how to lift it', () => {
  assert.match(PASSIVE_PATIENT_NOTICE, /pasivo/i);
  assert.match(PASSIVE_PATIENT_NOTICE, /solo lectura/i);
  assert.match(PASSIVE_PATIENT_NOTICE, /reactívalo/i);
});

test('the status changes at the passivate and reactivate routes of the patient', () => {
  assert.equal(
    patientStatusPath('p 1', 'PASSIVE'),
    '/patients/p%201/passivate',
  );
  assert.equal(
    patientStatusPath('p 1', 'ACTIVE'),
    '/patients/p%201/reactivate',
  );
});

test('only the 409 PATIENT_PASSIVE answer is a passive refusal', () => {
  assert.equal(isPassiveRefusal(refusal()), true);
  assert.equal(
    isPassiveRefusal(
      new ApiError({ statusCode: 409, code: 'OTHER', message: 'x' }),
    ),
    false,
  );
  assert.equal(isPassiveRefusal(new Error('PATIENT_PASSIVE')), false);
});

test.describe('every write form explains a refusal for a patient that became passive', () => {
  for (const [name, message] of [
    ['vital signs', saveVitalSignsFailureMessage],
    ['health controls', saveHealthControlFailureMessage],
    ['encounters', saveEncounterFailureMessage],
    ['the odontogram', saveFailureMessage],
    ['reserving an appointment', reserveFailureMessage],
  ]) {
    test(name, () => {
      assert.equal(message(refusal()), PASSIVE_REFUSAL_MESSAGE);
    });
  }
});

test('failing to change the status says what went wrong', () => {
  assert.equal(
    changeStatusFailureMessage(
      new ApiError({
        statusCode: 404,
        code: 'PATIENT_NOT_FOUND',
        message: 'x',
      }),
    ),
    'No se encontró el paciente.',
  );
  assert.match(
    changeStatusFailureMessage(new SubmissionUnconfirmedError()),
    /No se pudo confirmar/,
  );
  assert.match(changeStatusFailureMessage(new Error('boom')), /Inténtalo/);
});
