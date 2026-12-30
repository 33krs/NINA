import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../src/lib/api-client.ts';
import {
  BACKGROUND_FIELDS,
  EMPTY_BACKGROUND_FORM,
  backgroundForm,
  familyHistoryLabel,
  firstProblemErrors,
  primaryRecordInput,
  saveBackgroundFailureMessage,
  validateBackground,
} from '../src/lib/patient-background.ts';

const I10 = { code: 'I10', name: 'Hipertensión esencial (primaria)' };

test('the background sends only what was written, trimmed', () => {
  assert.deepEqual(
    validateBackground({
      ...EMPTY_BACKGROUND_FORM,
      allergies: ' Penicilina ',
      habits: '  ',
      familyHistory: [
        { condition: ' Diabetes ', relationship: 'MOTHER' },
        { condition: ' ', relationship: '' },
      ],
    }),
    {
      ok: true,
      input: {
        allergies: 'Penicilina',
        familyHistory: [{ condition: 'Diabetes', relationship: 'MOTHER' }],
      },
    },
  );
});

test('a family row half filled in is refused in its place', () => {
  assert.deepEqual(
    validateBackground({
      ...EMPTY_BACKGROUND_FORM,
      familyHistory: [
        { condition: 'Asma', relationship: 'FATHER' },
        { condition: '', relationship: 'MOTHER' },
        { condition: 'Diabetes', relationship: '' },
      ],
    }),
    {
      ok: false,
      errors: {
        1: 'Escribe la patología del familiar.',
        2: 'Elige el parentesco.',
      },
    },
  );
});

test('a stored background opens in the form as it is', () => {
  const stored = {
    surgeries: null,
    allergies: 'Látex',
    regularMedications: null,
    habits: null,
    other: null,
    familyHistory: [{ condition: 'Asma', relationship: 'SIBLING' }],
    version: 3,
    updatedAt: '2026-12-27T12:00:00.000Z',
    updatedBy: { id: 'a', username: 'ana' },
  };
  const form = backgroundForm(stored);
  assert.deepEqual(form, {
    ...EMPTY_BACKGROUND_FORM,
    allergies: 'Látex',
    familyHistory: stored.familyHistory,
  });
  assert.deepEqual(validateBackground(form).input, {
    allergies: 'Látex',
    familyHistory: stored.familyHistory,
  });
  assert.equal(
    familyHistoryLabel(stored.familyHistory[0]),
    'Asma (hermano o hermana)',
  );
  assert.equal(BACKGROUND_FIELDS.length, 5);
});

test('a new patient carries its record only when something was written', () => {
  assert.deepEqual(primaryRecordInput({ familyHistory: [] }, []), {});
  assert.deepEqual(
    primaryRecordInput({ allergies: 'Látex', familyHistory: [] }, [
      { diagnosis: I10, startedOn: '' },
      { diagnosis: { code: 'J00', name: 'x' }, startedOn: '2026-01-02' },
    ]),
    {
      background: { allergies: 'Látex', familyHistory: [] },
      problems: [{ code: 'I10' }, { code: 'J00', startedOn: '2026-01-02' }],
    },
  );
});

test('a pathology does not start before the birth nor in the future', () => {
  const limits = { today: '2026-12-27', born: '2020-05-10' };
  const errors = (startedOn) =>
    Object.keys(firstProblemErrors([{ diagnosis: I10, startedOn }], limits));
  assert.deepEqual(errors(''), []);
  assert.deepEqual(errors('2020-05-10'), []);
  assert.deepEqual(errors('2020-05-09'), ['I10']);
  assert.deepEqual(errors('2026-12-28'), ['I10']);
});

test('a save over a newer background says what to do', () => {
  assert.match(
    saveBackgroundFailureMessage(
      new ApiError({
        statusCode: 409,
        code: 'BACKGROUND_VERSION_CONFLICT',
        message: 'x',
      }),
    ),
    /Otra persona cambió los antecedentes/,
  );
  assert.match(saveBackgroundFailureMessage(new Error('x')), /Inténtalo/);
});
