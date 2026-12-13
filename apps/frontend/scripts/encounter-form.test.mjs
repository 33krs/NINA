import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENCOUNTER_STATUSES,
  canEditEncounter,
  createEncounterInput,
  encounterBlockReason,
  encounterFormOf,
  encounterLockReason,
  newEncounterForm,
  saveEncounterFailureMessage,
  updateEncounterInput,
} from '../src/lib/encounter-form.ts';
import {
  ApiError,
  SessionUnavailableError,
  SubmissionUnconfirmedError,
} from '../src/lib/api-client.ts';

const APPOINTMENT = '7d1c0a52-3f0e-4c1c-9d6f-0f5b1f0a9a11';
const filled = {
  status: 'IN_PROGRESS',
  soapSubjective: 'Dolor al masticar',
  soapObjective: 'Caries en 36',
  soapAssessment: 'Caries profunda',
  soapPlan: 'Obturación',
};

test('the statuses of an encounter, in the order of its life', () => {
  assert.deepEqual(ENCOUNTER_STATUSES, [
    'SCHEDULED',
    'IN_PROGRESS',
    'COMPLETED',
    'CANCELLED',
  ]);
});

test('a new form starts in progress with every section empty', () => {
  assert.deepEqual(newEncounterForm(), {
    status: 'IN_PROGRESS',
    soapSubjective: '',
    soapObjective: '',
    soapAssessment: '',
    soapPlan: '',
  });
});

test('the form of an existing encounter has its status and its text, empty where there is none', () => {
  assert.deepEqual(
    encounterFormOf({
      id: 'x',
      status: 'SCHEDULED',
      soapSubjective: 'Dolor',
      soapObjective: null,
      soapAssessment: '',
      soapPlan: '  Control ',
    }),
    {
      status: 'SCHEDULED',
      soapSubjective: 'Dolor',
      soapObjective: '',
      soapAssessment: '',
      soapPlan: '  Control ',
    },
  );
});

test('a new encounter is created from a UUID appointment with its status and the sections that have text', () => {
  assert.deepEqual(createEncounterInput(APPOINTMENT, filled), {
    ok: true,
    input: { appointmentId: APPOINTMENT, ...filled },
  });
});

test('a blank section is left out of the body of a new encounter, not sent empty', () => {
  const result = createEncounterInput(APPOINTMENT, {
    ...filled,
    soapObjective: '',
    soapAssessment: '   \n',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.input).sort(), [
    'appointmentId',
    'soapPlan',
    'soapSubjective',
    'status',
  ]);
});

test('the text of a section is sent as written, not trimmed', () => {
  const result = createEncounterInput(APPOINTMENT, {
    ...filled,
    soapSubjective: '  Dolor\n  al masticar ',
  });
  assert.equal(result.input.soapSubjective, '  Dolor\n  al masticar ');
});

test('an appointment that is not a UUID or a status the API does not know is refused', () => {
  assert.deepEqual(createEncounterInput('abc', filled), {
    ok: false,
    errors: { appointmentId: 'La cita no es válida.' },
  });
  assert.deepEqual(
    createEncounterInput(APPOINTMENT, { ...filled, status: 'DONE' }),
    { ok: false, errors: { status: 'Elige un estado válido.' } },
  );
  assert.deepEqual(createEncounterInput('abc', { ...filled, status: '' }), {
    ok: false,
    errors: {
      appointmentId: 'La cita no es válida.',
      status: 'Elige un estado válido.',
    },
  });
});

test('an edit that changes nothing sends nothing', () => {
  assert.deepEqual(updateEncounterInput(filled, filled), {
    ok: true,
    input: {},
  });
});

test('an edit sends only what changed, so a section edited elsewhere is not written back', () => {
  assert.deepEqual(
    updateEncounterInput(
      { ...filled, soapObjective: 'Caries en 36 y 37' },
      filled,
    ),
    { ok: true, input: { soapObjective: 'Caries en 36 y 37' } },
  );
  assert.deepEqual(
    updateEncounterInput({ ...filled, status: 'COMPLETED' }, filled),
    { ok: true, input: { status: 'COMPLETED' } },
  );
});

test('an edit sends every section that changed, and only those', () => {
  const result = updateEncounterInput(
    { ...filled, soapSubjective: 'Sin dolor', soapPlan: 'Control' },
    filled,
  );
  assert.deepEqual(result, {
    ok: true,
    input: { soapSubjective: 'Sin dolor', soapPlan: 'Control' },
  });
});

test('an edit sends an emptied section as empty text, so a section can be emptied', () => {
  const result = updateEncounterInput(
    { ...filled, soapObjective: '', soapAssessment: '  ' },
    filled,
  );
  assert.deepEqual(result, {
    ok: true,
    input: { soapObjective: '', soapAssessment: '' },
  });
});

test('an edit sends the text as written, not trimmed', () => {
  const result = updateEncounterInput(
    { ...filled, soapPlan: '  Control\n  en 7 días ' },
    filled,
  );
  assert.equal(result.input.soapPlan, '  Control\n  en 7 días ');
});

test('a change in the spaces of a section counts as a change, because the text is clinical', () => {
  assert.deepEqual(
    updateEncounterInput({ ...filled, soapPlan: 'Obturación ' }, filled),
    { ok: true, input: { soapPlan: 'Obturación ' } },
  );
});

test('a section that had no text and still has none is not sent, however it was left', () => {
  const empty = { ...filled, soapPlan: '' };
  assert.deepEqual(updateEncounterInput({ ...empty, soapPlan: '   ' }, empty), {
    ok: true,
    input: {},
  });
});

test('an edit never carries the fields that are fixed when the encounter is created', () => {
  const result = updateEncounterInput(
    {
      ...filled,
      status: 'COMPLETED',
      soapPlan: 'Control',
      patientId: 'p',
      appointmentId: APPOINTMENT,
      date: '2026-01-01',
    },
    filled,
  );
  assert.deepEqual(Object.keys(result.input).sort(), ['soapPlan', 'status']);
});

test('an edit with an unknown status is refused, changed or not', () => {
  const refused = { ok: false, errors: { status: 'Elige un estado válido.' } };
  assert.deepEqual(
    updateEncounterInput({ ...filled, status: 'DONE' }, filled),
    refused,
  );
  assert.deepEqual(
    updateEncounterInput(
      { ...filled, status: 'DONE' },
      { ...filled, status: 'DONE' },
    ),
    refused,
  );
});

test('every status is accepted by both bodies', () => {
  for (const status of ENCOUNTER_STATUSES) {
    assert.equal(
      createEncounterInput(APPOINTMENT, { ...filled, status }).ok,
      true,
    );
    assert.equal(updateEncounterInput({ ...filled, status }, filled).ok, true);
  }
});

test('an appointment without an encounter that is not cancelled takes one', () => {
  for (const status of ['PENDING', 'CONFIRMED'])
    assert.equal(
      encounterBlockReason({ status, hasEncounter: false }),
      null,
      status,
    );
});

test('a cancelled appointment or one with an encounter does not take another', () => {
  assert.equal(
    encounterBlockReason({ status: 'CANCELLED', hasEncounter: false }),
    'La cita está cancelada: no admite encuentros.',
  );
  assert.equal(
    encounterBlockReason({ status: 'CONFIRMED', hasEncounter: true }),
    'Esta cita ya tiene un encuentro registrado.',
  );
  assert.equal(
    encounterBlockReason({ status: 'PENDING', hasEncounter: true }),
    'Esta cita ya tiene un encuentro registrado.',
  );
});

test('a cancelled appointment with an encounter is told as cancelled, like the API', () => {
  assert.equal(
    encounterBlockReason({ status: 'CANCELLED', hasEncounter: true }),
    'La cita está cancelada: no admite encuentros.',
  );
});

test('a completed encounter says why it cannot be edited, and the others say nothing', () => {
  assert.equal(
    encounterLockReason({ status: 'COMPLETED' }),
    'El encuentro está completado y ya no se puede editar.',
  );
  for (const status of ['SCHEDULED', 'IN_PROGRESS', 'CANCELLED'])
    assert.equal(encounterLockReason({ status }), null, status);
});

test('the lock reason and the edit rule never disagree', () => {
  for (const status of ENCOUNTER_STATUSES)
    assert.equal(
      encounterLockReason({ status }) === null,
      canEditEncounter({ status }),
      status,
    );
});

test('the lock reason is the same text the API refusal shows', () => {
  assert.equal(
    encounterLockReason({ status: 'COMPLETED' }),
    saveEncounterFailureMessage(apiError(409, 'ENCOUNTER_COMPLETED')),
  );
});

test('only a completed encounter is locked', () => {
  assert.equal(canEditEncounter({ status: 'COMPLETED' }), false);
  for (const status of ['SCHEDULED', 'IN_PROGRESS', 'CANCELLED'])
    assert.equal(canEditEncounter({ status }), true, status);
});

const apiError = (statusCode, code) =>
  new ApiError({ statusCode, code, message: 'refused' });

test('each way saving an encounter fails has its message', () => {
  assert.equal(
    saveEncounterFailureMessage(apiError(409, 'ENCOUNTER_COMPLETED')),
    'El encuentro está completado y ya no se puede editar.',
  );
  assert.equal(
    saveEncounterFailureMessage(apiError(404, 'ENCOUNTER_NOT_FOUND')),
    'No se encontró el encuentro.',
  );
  assert.equal(
    saveEncounterFailureMessage(apiError(404, 'APPOINTMENT_NOT_FOUND')),
    'No se encontró la cita.',
  );
  assert.equal(
    saveEncounterFailureMessage(apiError(409, 'ENCOUNTER_ALREADY_RECORDED')),
    'Esta cita ya tiene un encuentro registrado.',
  );
  assert.equal(
    saveEncounterFailureMessage(apiError(409, 'APPOINTMENT_CANCELLED')),
    'La cita está cancelada: no admite encuentros.',
  );
  assert.equal(
    saveEncounterFailureMessage(apiError(400, 'VALIDATION_FAILED')),
    'Revisa los datos del formulario e inténtalo de nuevo.',
  );
  assert.equal(
    saveEncounterFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si el encuentro quedó guardado. Revisa el historial antes de intentarlo de nuevo.',
  );
});

test('any other failure gets the generic message', () => {
  for (const error of [
    apiError(500, 'INTERNAL_SERVER_ERROR'),
    apiError(409, 'PATIENT_RUT_TAKEN'),
    new SessionUnavailableError(),
    new Error('boom'),
    undefined,
  ])
    assert.equal(
      saveEncounterFailureMessage(error),
      'No se pudo guardar el encuentro. Inténtalo de nuevo.',
      String(error),
    );
});
