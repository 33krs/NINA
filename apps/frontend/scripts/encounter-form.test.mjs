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
  symptoms: 'Dolor de muela',
  soapSubjective: 'Dolor al masticar',
  soapObjective: 'Caries en 36',
  soapAssessment: 'Caries profunda',
  soapPlan: 'Obturación',
  diagnoses: [],
};
const I10 = {
  code: 'I10',
  name: 'Hipertensión esencial (primaria)',
  isPrincipal: true,
};
const K30 = { code: 'K30', name: 'Dispepsia', isPrincipal: false };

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
    symptoms: '',
    soapSubjective: '',
    soapObjective: '',
    soapAssessment: '',
    soapPlan: '',
    diagnoses: [],
  });
});

test('the form of an existing encounter has its status and its text, empty where there is none', () => {
  assert.deepEqual(
    encounterFormOf({
      id: 'x',
      status: 'SCHEDULED',
      symptoms: null,
      soapSubjective: 'Dolor',
      soapObjective: null,
      soapAssessment: '',
      soapPlan: '  Control ',
      diagnoses: [I10, K30],
    }),
    {
      status: 'SCHEDULED',
      symptoms: '',
      soapSubjective: 'Dolor',
      soapObjective: '',
      soapAssessment: '',
      soapPlan: '  Control ',
      diagnoses: [I10, K30],
    },
  );
});

test('the form copies the diagnoses of the encounter, so editing it does not touch the encounter', () => {
  const encounter = { status: 'SCHEDULED', diagnoses: [I10] };
  const form = encounterFormOf(encounter);
  form.diagnoses.push(K30);
  assert.deepEqual(encounter.diagnoses, [I10]);
});

test('a new encounter is created from a UUID appointment with its status and the sections that have text', () => {
  const { diagnoses, ...text } = filled;
  assert.deepEqual(diagnoses, []);
  assert.deepEqual(createEncounterInput(APPOINTMENT, filled), {
    ok: true,
    input: { appointmentId: APPOINTMENT, ...text },
  });
});

test('a new encounter sends its diagnoses as codes and principal, and none when it has none', () => {
  const withDiagnoses = createEncounterInput(APPOINTMENT, {
    ...filled,
    diagnoses: [I10, K30],
  });
  assert.equal(withDiagnoses.ok, true);
  assert.deepEqual(withDiagnoses.input.diagnoses, [
    { code: 'I10', isPrincipal: true },
    { code: 'K30', isPrincipal: false },
  ]);
  const without = createEncounterInput(APPOINTMENT, filled);
  assert.equal('diagnoses' in without.input, false);
});

test('a new encounter with a list the API would refuse is refused before it is sent', () => {
  assert.deepEqual(
    createEncounterInput(APPOINTMENT, {
      ...filled,
      diagnoses: [{ ...I10, isPrincipal: false }, K30],
    }),
    {
      ok: false,
      errors: { diagnoses: 'Marca cuál es el diagnóstico principal.' },
    },
  );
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
    'symptoms',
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

test('an edit sends the diagnoses only when they changed, in any order', () => {
  const initial = { ...filled, diagnoses: [I10, K30] };
  assert.deepEqual(
    updateEncounterInput({ ...initial, diagnoses: [K30, I10] }, initial),
    { ok: true, input: {} },
  );
  assert.deepEqual(
    updateEncounterInput(
      {
        ...initial,
        diagnoses: [
          { ...I10, isPrincipal: false },
          { ...K30, isPrincipal: true },
        ],
      },
      initial,
    ),
    {
      ok: true,
      input: {
        diagnoses: [
          { code: 'I10', isPrincipal: false },
          { code: 'K30', isPrincipal: true },
        ],
      },
    },
  );
  assert.deepEqual(
    updateEncounterInput({ ...initial, status: 'COMPLETED' }, initial),
    { ok: true, input: { status: 'COMPLETED' } },
  );
});

test('an edit clears the diagnoses by sending an empty list', () => {
  const initial = { ...filled, diagnoses: [I10] };
  assert.deepEqual(
    updateEncounterInput({ ...initial, diagnoses: [] }, initial),
    {
      ok: true,
      input: { diagnoses: [] },
    },
  );
});

test('an edit with a list the API would refuse is refused, but an unchanged one is not checked', () => {
  const initial = { ...filled, diagnoses: [I10, K30] };
  assert.deepEqual(
    updateEncounterInput({ ...initial, diagnoses: [{ ...K30 }] }, initial),
    {
      ok: false,
      errors: { diagnoses: 'Marca cuál es el diagnóstico principal.' },
    },
  );
  // A list saved before, which this form did not change, is not this form's to refuse.
  const odd = { ...filled, diagnoses: [{ ...I10, isPrincipal: false }] };
  assert.deepEqual(updateEncounterInput(odd, odd), { ok: true, input: {} });
});

test('an edit sends only what changed, so a section edited elsewhere is not written back', () => {
  assert.deepEqual(
    updateEncounterInput(
      { ...filled, soapObjective: 'Caries en 36 y 37' },
      filled,
    ),
    { ok: true, input: { soapObjective: 'Caries en 36 y 37' } },
  );
  // Another status needs no diagnosis; completing needs one (it has it here).
  assert.deepEqual(
    updateEncounterInput({ ...filled, status: 'CANCELLED' }, filled),
    { ok: true, input: { status: 'CANCELLED' } },
  );
  const diagnosed = { ...filled, diagnoses: [I10] };
  assert.deepEqual(
    updateEncounterInput({ ...diagnosed, status: 'COMPLETED' }, diagnosed),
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
  const diagnosed = { ...filled, diagnoses: [I10] };
  const result = updateEncounterInput(
    {
      ...diagnosed,
      status: 'COMPLETED',
      soapPlan: 'Control',
      patientId: 'p',
      appointmentId: APPOINTMENT,
      date: '2026-01-01',
    },
    diagnosed,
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

test('every status is accepted by both bodies, once the encounter has a diagnosis', () => {
  const diagnosed = { ...filled, diagnoses: [I10] };
  for (const status of ENCOUNTER_STATUSES) {
    assert.equal(
      createEncounterInput(APPOINTMENT, { ...diagnosed, status }).ok,
      true,
    );
    assert.equal(
      updateEncounterInput({ ...diagnosed, status }, diagnosed).ok,
      true,
    );
  }
});

const NEEDS_DIAGNOSIS =
  'Para completar el encuentro, agrega al menos un diagnóstico.';

test('a new encounter cannot be completed with no diagnosis, and the other statuses can be saved with none', () => {
  assert.deepEqual(
    createEncounterInput(APPOINTMENT, { ...filled, status: 'COMPLETED' }),
    { ok: false, errors: { diagnoses: NEEDS_DIAGNOSIS } },
  );
  for (const status of ['SCHEDULED', 'IN_PROGRESS', 'CANCELLED'])
    assert.equal(
      createEncounterInput(APPOINTMENT, { ...filled, status }).ok,
      true,
    );
  const completed = createEncounterInput(APPOINTMENT, {
    ...filled,
    status: 'COMPLETED',
    diagnoses: [I10],
  });
  assert.equal(completed.ok, true);
  assert.deepEqual(completed.input.diagnoses, [
    { code: 'I10', isPrincipal: true },
  ]);
});

test('a completed encounter with a list the API would refuse is told that first', () => {
  assert.deepEqual(
    createEncounterInput(APPOINTMENT, {
      ...filled,
      status: 'COMPLETED',
      diagnoses: [{ ...K30 }],
    }),
    {
      ok: false,
      errors: { diagnoses: 'Marca cuál es el diagnóstico principal.' },
    },
  );
});

test('an edit cannot complete an encounter that has no diagnosis, even when the list did not change', () => {
  assert.deepEqual(
    updateEncounterInput({ ...filled, status: 'COMPLETED' }, filled),
    { ok: false, errors: { diagnoses: NEEDS_DIAGNOSIS } },
  );
  // Completing while clearing the list is the same refusal.
  const initial = { ...filled, diagnoses: [I10] };
  assert.deepEqual(
    updateEncounterInput(
      { ...initial, status: 'COMPLETED', diagnoses: [] },
      initial,
    ),
    { ok: false, errors: { diagnoses: NEEDS_DIAGNOSIS } },
  );
});

test('an edit completes an encounter that has a diagnosis, the saved one or one added now', () => {
  const initial = { ...filled, diagnoses: [I10] };
  // The list was not changed: only the status is sent, the API counts the saved one.
  assert.deepEqual(
    updateEncounterInput({ ...initial, status: 'COMPLETED' }, initial),
    { ok: true, input: { status: 'COMPLETED' } },
  );
  assert.deepEqual(
    updateEncounterInput(
      { ...filled, status: 'COMPLETED', diagnoses: [I10] },
      filled,
    ),
    {
      ok: true,
      input: {
        status: 'COMPLETED',
        diagnoses: [{ code: 'I10', isPrincipal: true }],
      },
    },
  );
});

test('an edit that does not complete asks for no diagnosis, and clearing the list stays possible', () => {
  const initial = { ...filled, diagnoses: [I10] };
  assert.deepEqual(
    updateEncounterInput({ ...initial, diagnoses: [] }, initial),
    { ok: true, input: { diagnoses: [] } },
  );
  for (const status of ['SCHEDULED', 'CANCELLED'])
    assert.deepEqual(updateEncounterInput({ ...filled, status }, filled), {
      ok: true,
      input: { status },
    });
  // An encounter already completed that nobody changes is not this form's to refuse.
  const legacy = { ...filled, status: 'COMPLETED' };
  assert.deepEqual(updateEncounterInput(legacy, legacy), {
    ok: true,
    input: {},
  });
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

const apiError = (statusCode, code, details) =>
  new ApiError({ statusCode, code, message: 'refused', details });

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
  // The API refuses a completion because the list was cleared from another tab.
  const needed =
    'diagnoses must have at least one entry to complete the encounter';
  assert.equal(
    saveEncounterFailureMessage(
      apiError(400, 'VALIDATION_FAILED', [
        { field: 'diagnoses', message: needed },
      ]),
    ),
    'Para completar el encuentro, agrega al menos un diagnóstico.',
  );
  assert.equal(
    saveEncounterFailureMessage(
      apiError(400, 'VALIDATION_FAILED', [
        {
          field: 'diagnoses',
          message: 'diagnoses must have exactly one principal diagnosis',
        },
      ]),
    ),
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
