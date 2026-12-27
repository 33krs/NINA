import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createEncounterInput,
  updateEncounterInput,
  saveEncounterFailureMessage,
  encounterFormOf,
  newEncounterForm,
} from '../src/lib/encounter-form.ts';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';

const APPT = '7d1c0a52-3f0e-4c1c-9d6f-0f5b1f0a9a11';
const MSG = 'Para completar el encuentro, agrega al menos un diagnóstico.';
const I10 = {
  code: 'I10',
  name: 'Hipertensión esencial (primaria)',
  isPrincipal: true,
};
const K30 = { code: 'K30', name: 'Dispepsia', isPrincipal: false };
const E11 = { code: 'E11.9', name: 'Diabetes', isPrincipal: true };
const form = (over = {}) => ({ ...newEncounterForm(), ...over });
const saved = (over = {}) =>
  encounterFormOf({
    status: 'IN_PROGRESS',
    symptoms: null,
    soapSubjective: 's',
    soapObjective: null,
    soapAssessment: null,
    soapPlan: null,
    diagnoses: [],
    ...over,
  });

test('create: COMPLETED with no diagnoses is refused under diagnoses and nothing else', () => {
  assert.deepEqual(createEncounterInput(APPT, form({ status: 'COMPLETED' })), {
    ok: false,
    errors: { diagnoses: MSG },
  });
  assert.deepEqual(
    createEncounterInput(
      APPT,
      form({ status: 'COMPLETED', soapSubjective: 'x' }),
    ),
    { ok: false, errors: { diagnoses: MSG } },
  );
});
test('create: COMPLETED with a diagnosis is sent', () => {
  assert.deepEqual(
    createEncounterInput(APPT, form({ status: 'COMPLETED', diagnoses: [I10] })),
    {
      ok: true,
      input: {
        appointmentId: APPT,
        status: 'COMPLETED',
        diagnoses: [{ code: 'I10', isPrincipal: true }],
      },
    },
  );
});
test('create: other statuses with none are sent without the field', () => {
  for (const status of ['SCHEDULED', 'IN_PROGRESS', 'CANCELLED'])
    assert.deepEqual(createEncounterInput(APPT, form({ status })), {
      ok: true,
      input: { appointmentId: APPT, status },
    });
});
test('create: a bad list keeps its own message, not the completion one; bad appointment and status keep theirs', () => {
  assert.deepEqual(
    createEncounterInput(
      APPT,
      form({
        status: 'COMPLETED',
        diagnoses: [{ ...I10, isPrincipal: false }],
      }),
    ),
    {
      ok: false,
      errors: { diagnoses: 'Marca cuál es el diagnóstico principal.' },
    },
  );
  assert.deepEqual(
    createEncounterInput('nope', form({ status: 'COMPLETED' })),
    {
      ok: false,
      errors: { appointmentId: 'La cita no es válida.', diagnoses: MSG },
    },
  );
  assert.deepEqual(createEncounterInput(APPT, form({ status: 'DONE' })), {
    ok: false,
    errors: { status: 'Elige un estado válido.' },
  });
});
test('update: status changed to COMPLETED with an unchanged empty list is refused', () => {
  const initial = saved();
  assert.deepEqual(
    updateEncounterInput({ ...initial, status: 'COMPLETED' }, initial),
    { ok: false, errors: { diagnoses: MSG } },
  );
});
test('update: status to COMPLETED with an unchanged saved list sends only the status', () => {
  const initial = saved({ diagnoses: [I10, K30] });
  assert.deepEqual(
    updateEncounterInput({ ...initial, status: 'COMPLETED' }, initial),
    { ok: true, input: { status: 'COMPLETED' } },
  );
});
test('update: clearing the list while completing is refused (nothing sent)', () => {
  const initial = saved({ diagnoses: [I10] });
  assert.deepEqual(
    updateEncounterInput(
      { ...initial, status: 'COMPLETED', diagnoses: [] },
      initial,
    ),
    { ok: false, errors: { diagnoses: MSG } },
  );
});
test('update: add then remove a diagnosis while completing (back to empty) is refused', () => {
  const initial = saved();
  let values = { ...initial, status: 'COMPLETED', diagnoses: [I10] };
  assert.equal(updateEncounterInput(values, initial).ok, true);
  values = { ...values, diagnoses: [] };
  assert.deepEqual(updateEncounterInput(values, initial), {
    ok: false,
    errors: { diagnoses: MSG },
  });
});
test('update: status toggled COMPLETED and back to the initial one asks nothing', () => {
  const initial = saved();
  assert.deepEqual(
    updateEncounterInput({ ...initial, status: 'IN_PROGRESS' }, initial),
    { ok: true, input: {} },
  );
});
test('update: status changed away from COMPLETED-less states with empty list is fine and clearing is sent as []', () => {
  const initial = saved({ diagnoses: [I10] });
  assert.deepEqual(
    updateEncounterInput(
      { ...initial, status: 'CANCELLED', diagnoses: [] },
      initial,
    ),
    { ok: true, input: { status: 'CANCELLED', diagnoses: [] } },
  );
  assert.deepEqual(
    updateEncounterInput({ ...initial, diagnoses: [] }, initial),
    { ok: true, input: { diagnoses: [] } },
  );
});
test('update: an already completed legacy form with no diagnoses, untouched or with text, is not refused by this rule', () => {
  const initial = saved({ status: 'COMPLETED' });
  assert.deepEqual(updateEncounterInput(initial, initial), {
    ok: true,
    input: {},
  });
  assert.deepEqual(
    updateEncounterInput({ ...initial, soapPlan: 'x' }, initial),
    { ok: true, input: { soapPlan: 'x' } },
  );
});
test('update: unknown status keeps its message; a bad changed list keeps its own, before the completion one', () => {
  const initial = saved();
  assert.deepEqual(
    updateEncounterInput({ ...initial, status: 'DONE' }, initial),
    { ok: false, errors: { status: 'Elige un estado válido.' } },
  );
  assert.deepEqual(
    updateEncounterInput(
      {
        ...initial,
        status: 'COMPLETED',
        diagnoses: [E11, { ...I10 }, { ...K30, isPrincipal: true }],
      },
      initial,
    ),
    {
      ok: false,
      errors: { diagnoses: 'Solo un diagnóstico puede ser el principal.' },
    },
  );
  assert.deepEqual(
    updateEncounterInput(
      {
        ...initial,
        status: 'COMPLETED',
        diagnoses: [{ ...I10, isPrincipal: false }],
      },
      initial,
    ),
    {
      ok: false,
      errors: { diagnoses: 'Marca cuál es el diagnóstico principal.' },
    },
  );
});
test('update: reordering a saved list while completing sends only the status', () => {
  const initial = saved({ diagnoses: [I10, K30] });
  assert.deepEqual(
    updateEncounterInput(
      { ...initial, status: 'COMPLETED', diagnoses: [K30, I10] },
      initial,
    ),
    { ok: true, input: { status: 'COMPLETED' } },
  );
});
const apiError = (over) =>
  new ApiError({
    statusCode: 400,
    code: 'VALIDATION_FAILED',
    message: 'x',
    ...over,
  });
test('failure message: the API refusal (exact real body) shows the completion message; other 400s stay generic', () => {
  const realBody = {
    statusCode: 400,
    code: 'VALIDATION_FAILED',
    message: 'diagnoses must have at least one entry to complete the encounter',
    details: [
      {
        field: 'diagnoses',
        message:
          'diagnoses must have at least one entry to complete the encounter',
      },
    ],
  };
  assert.equal(saveEncounterFailureMessage(new ApiError(realBody)), MSG);
  const generic = 'Revisa los datos del formulario e inténtalo de nuevo.';
  assert.equal(
    saveEncounterFailureMessage(
      apiError({
        details: [
          {
            field: 'diagnoses',
            message: 'diagnoses must have exactly one principal diagnosis',
          },
        ],
      }),
    ),
    generic,
  );
  assert.equal(
    saveEncounterFailureMessage(
      apiError({
        details: [
          {
            field: 'status',
            message:
              'diagnoses must have at least one entry to complete the encounter',
          },
        ],
      }),
    ),
    generic,
  );
  assert.equal(
    saveEncounterFailureMessage(apiError({ details: undefined })),
    generic,
  );
  assert.equal(
    saveEncounterFailureMessage(apiError({ details: [null, 3, 'x'] })),
    generic,
  );
  assert.equal(
    saveEncounterFailureMessage(apiError({ details: 'diagnoses' })),
    generic,
  );
  // mixed details: the completion one among others still counts
  assert.equal(
    saveEncounterFailureMessage(
      apiError({
        details: [
          { field: 'status', message: 'a' },
          {
            field: 'diagnoses',
            message:
              'diagnoses must have at least one entry to complete the encounter',
          },
        ],
      }),
    ),
    MSG,
  );
  // other codes keep precedence
  assert.equal(
    saveEncounterFailureMessage(
      new ApiError({
        statusCode: 409,
        code: 'ENCOUNTER_COMPLETED',
        message: 'c',
      }),
    ),
    'El encuentro está completado y ya no se puede editar.',
  );
  assert.equal(
    saveEncounterFailureMessage(
      new ApiError({
        statusCode: 500,
        code: 'X',
        message: 'c',
        details: [
          {
            field: 'diagnoses',
            message:
              'diagnoses must have at least one entry to complete the encounter',
          },
        ],
      }),
    ),
    'No se pudo guardar el encuentro. Inténtalo de nuevo.',
  );
  assert.equal(
    saveEncounterFailureMessage(new SubmissionUnconfirmedError()).startsWith(
      'No se pudo confirmar',
    ),
    true,
  );
});

test('says why a deactivated professional takes no encounter', () => {
  assert.equal(
    saveEncounterFailureMessage(
      new ApiError({
        statusCode: 404,
        code: 'PROFESSIONAL_NOT_FOUND',
        message: 'x',
      }),
    ),
    'La cuenta del profesional de la cita no está activa: no admite un encuentro.',
  );
});
