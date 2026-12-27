import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  answerText,
  answersInput,
  availableHealthControlsPath,
  controlGroups,
  controlHistory,
  emptyAnswersForm,
  freeControls,
  healthControlInput,
  patientHealthControlsPath,
  saveHealthControlFailureMessage,
  scoreText,
} from '../src/lib/health-controls.ts';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';

const ENCOUNTER = '7d1c0a52-3f0e-4c1c-9d6f-0f5b1f0a9a11';

/** The shape GET /patients/:id/health-controls/available returns. */
const DEFINITION = {
  id: 'practice-adult',
  version: 1,
  title: 'Control de práctica: adulto',
  description: 'Control simplificado para practicar.',
  minAgeYears: 18,
  fields: [
    {
      key: 'smoker',
      label: '¿Fuma actualmente?',
      type: 'boolean',
      required: true,
    },
    {
      key: 'physicalActivity',
      label: 'Actividad física',
      type: 'select',
      required: true,
      options: [
        { value: 'NONE', label: 'Sedentario' },
        { value: 'REGULAR', label: 'Regular' },
      ],
    },
    {
      key: 'symptoms',
      label: 'Síntomas',
      type: 'multiselect',
      options: [
        { value: 'DYSPNEA', label: 'Disnea' },
        { value: 'EDEMA', label: 'Edema' },
      ],
    },
    {
      key: 'waistCm',
      label: 'Cintura',
      type: 'number',
      min: 40,
      max: 200,
      decimals: 1,
      unit: 'cm',
    },
    { key: 'nextControlDate', label: 'Próximo control', type: 'date' },
    { key: 'notes', label: 'Observaciones', type: 'text', maxLength: 10 },
  ],
  score: {
    label: 'Puntaje de práctica',
    results: [
      { min: 0, code: 'LOW', label: 'Riesgo bajo (práctica)' },
      { min: 4, code: 'HIGH', label: 'Riesgo alto (práctica)' },
    ],
  },
};

const form = (values) => ({ ...emptyAnswersForm(DEFINITION), ...values });
const record = (id, recordedAt, answers, score = null) => ({
  id,
  patientId: 'p1',
  encounterId: null,
  recordedById: 'u1',
  recordedAt,
  definitionId: 'practice-adult',
  definitionVersion: 1,
  title: 'Control de práctica: adulto',
  fields: DEFINITION.fields,
  answers,
  score,
});

test('an empty form has one empty value per field: a list for a multiple choice', () => {
  assert.deepEqual(emptyAnswersForm(DEFINITION), {
    smoker: '',
    physicalActivity: '',
    symptoms: [],
    waistCm: '',
    nextControlDate: '',
    notes: '',
  });
});

test('turns the form into typed answers, dropping what was left empty', () => {
  assert.deepEqual(
    answersInput(
      DEFINITION,
      form({
        smoker: 'no',
        physicalActivity: 'REGULAR',
        symptoms: ['EDEMA'],
        waistCm: ' 92,5 ',
        nextControlDate: '2027-06-16',
        notes: '  ok  ',
      }),
    ),
    {
      ok: true,
      answers: {
        smoker: false,
        physicalActivity: 'REGULAR',
        symptoms: ['EDEMA'],
        waistCm: 92.5,
        nextControlDate: '2027-06-16',
        notes: 'ok',
      },
    },
  );
  assert.deepEqual(
    answersInput(DEFINITION, form({ smoker: 'yes', physicalActivity: 'NONE' })),
    { ok: true, answers: { smoker: true, physicalActivity: 'NONE' } },
  );
});

test('names each required field left empty', () => {
  assert.deepEqual(answersInput(DEFINITION, form({})), {
    ok: false,
    errors: {
      smoker: 'Este campo es obligatorio.',
      physicalActivity: 'Este campo es obligatorio.',
    },
  });
});

test('refuses a number that is not one, out of range or with too many decimals', () => {
  const error = (waistCm) =>
    answersInput(
      DEFINITION,
      form({ smoker: 'no', physicalActivity: 'NONE', waistCm }),
    ).errors?.waistCm;

  assert.equal(error('abc'), 'Ingresa un número.');
  assert.equal(error('1e2'), 'Ingresa un número.');
  assert.equal(error('39,9'), 'Debe estar entre 40 y 200 cm.');
  assert.equal(error('92,55'), 'Usa como máximo 1 decimal.');
});

test('refuses free text over its length and a malformed date', () => {
  const result = answersInput(
    DEFINITION,
    form({
      smoker: 'no',
      physicalActivity: 'NONE',
      notes: 'x'.repeat(11),
      nextControlDate: '16-06-2027',
    }),
  );

  assert.deepEqual(result.errors, {
    notes: 'Usa como máximo 10 caracteres.',
    nextControlDate: 'Ingresa una fecha válida.',
  });
});

test('builds the request body, with the encounter only when there is one', () => {
  const answers = { smoker: true, physicalActivity: 'NONE' };

  assert.deepEqual(healthControlInput(DEFINITION, answers), {
    definitionId: 'practice-adult',
    answers,
  });
  assert.deepEqual(healthControlInput(DEFINITION, answers, ENCOUNTER), {
    definitionId: 'practice-adult',
    encounterId: ENCOUNTER,
    answers,
  });
});

test('shows each answer as text in Spanish', () => {
  const [smoker, activity, symptoms, waist, next, notes] = DEFINITION.fields;

  assert.equal(answerText(smoker, true), 'Sí');
  assert.equal(answerText(smoker, false), 'No');
  assert.equal(answerText(activity, 'REGULAR'), 'Regular');
  assert.equal(answerText(symptoms, ['DYSPNEA', 'EDEMA']), 'Disnea, Edema');
  assert.equal(answerText(waist, 92.5), '92,5 cm');
  assert.equal(answerText(next, '2027-06-16'), '16-06-2027');
  assert.equal(answerText(notes, 'ok'), 'ok');
  assert.equal(answerText(notes, undefined), '—');
});

test('shows the score with its result', () => {
  assert.equal(
    scoreText({
      label: 'Puntaje de práctica',
      value: 5,
      code: 'HIGH',
      result: 'Riesgo alto (práctica)',
    }),
    'Puntaje de práctica: 5 · Riesgo alto (práctica)',
  );
  assert.equal(scoreText(null), null);
});

test('the history shows each field in columns by date, newest first', () => {
  const history = controlHistory(DEFINITION.fields, [
    record(
      'h1',
      '2026-01-10T10:00:00.000Z',
      { smoker: false, physicalActivity: 'REGULAR' },
      {
        label: 'Puntaje de práctica',
        value: 0,
        code: 'LOW',
        result: 'Riesgo bajo (práctica)',
      },
    ),
    record(
      'h2',
      '2026-12-16T10:00:00.000Z',
      { smoker: true, physicalActivity: 'NONE', waistCm: 101 },
      {
        label: 'Puntaje de práctica',
        value: 4,
        code: 'HIGH',
        result: 'Riesgo alto (práctica)',
      },
    ),
  ]);

  assert.deepEqual(
    history.columns.map((column) => column.id),
    ['h2', 'h1'],
  );
  assert.deepEqual(history.rows, [
    { label: '¿Fuma actualmente?', cells: ['Sí', 'No'] },
    { label: 'Actividad física', cells: ['Sedentario', 'Regular'] },
    { label: 'Síntomas', cells: ['—', '—'] },
    { label: 'Cintura', cells: ['101 cm', '—'] },
    { label: 'Próximo control', cells: ['—', '—'] },
    { label: 'Observaciones', cells: ['—', '—'] },
    {
      label: 'Puntaje de práctica',
      cells: ['4 · Riesgo alto (práctica)', '0 · Riesgo bajo (práctica)'],
    },
  ]);
});

test('builds the paths of the patient health controls', () => {
  assert.equal(
    patientHealthControlsPath('a b', { page: 2 }),
    '/patients/a%20b/health-controls?page=2',
  );
  assert.equal(
    patientHealthControlsPath('p1', {}),
    '/patients/p1/health-controls',
  );
  assert.equal(
    availableHealthControlsPath('p1'),
    '/patients/p1/health-controls/available',
  );
});

test('explains why a save failed', () => {
  const api = (status, code) =>
    new ApiError({ statusCode: status, code, message: 'x' });

  assert.equal(
    saveHealthControlFailureMessage(api(409, 'ENCOUNTER_COMPLETED')),
    'El encuentro está completado: ya no admite controles.',
  );
  assert.equal(
    saveHealthControlFailureMessage(api(404, 'PATIENT_NOT_FOUND')),
    'No se encontró el paciente.',
  );
  assert.equal(
    saveHealthControlFailureMessage(api(400, 'VALIDATION_FAILED')),
    'Revisa las respuestas e inténtalo de nuevo.',
  );
  assert.equal(
    saveHealthControlFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si el control quedó guardado. Revisa la lista antes de intentarlo de nuevo.',
  );
  assert.equal(
    saveHealthControlFailureMessage(new Error('x')),
    'No se pudo guardar el control. Inténtalo de nuevo.',
  );
});

test('groups the records by control and version, each with its own fields', () => {
  const other = { ...record('x1', '2026-12-17T10:00:00.000Z', {}) };
  const groups = controlGroups([
    record('h1', '2026-01-10T10:00:00.000Z', {}),
    { ...other, definitionVersion: 2, fields: [], title: null },
    { ...other, id: 'x2', definitionId: 'unknown', fields: null },
    record('h2', '2026-12-16T10:00:00.000Z', {}),
  ]);

  assert.deepEqual(
    groups.map(({ key, title, records }) => [
      key,
      title,
      records.map(({ id }) => id),
    ]),
    [
      ['practice-adult@1', 'Control de práctica: adulto', ['h1', 'h2']],
      ['practice-adult@2', 'practice-adult', ['x1']],
    ],
  );
});

test('the supervision control is not chosen by hand', () => {
  assert.deepEqual(
    freeControls([{ id: 'general-control' }, { id: 'supervision-control' }]),
    [{ id: 'general-control' }],
  );
});
