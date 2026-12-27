import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';
import {
  createHealthProblemInput,
  healthProblemFormErrors,
  newHealthProblemForm,
  patientHealthProblemsPath,
  problemDates,
  problemLabel,
  resolutionError,
  resolveHealthProblemFailureMessage,
  resolveHealthProblemInput,
  resolveHealthProblemPath,
  saveHealthProblemFailureMessage,
  showsNoActiveNotice,
  splitProblems,
} from '../src/lib/health-problems.ts';
import { PASSIVE_REFUSAL_MESSAGE } from '../src/lib/patient-status.ts';

const I10 = { code: 'I10', name: 'Hipertensión esencial (primaria)' };
const TODAY = '2026-12-20';
const problem = (overrides) => ({
  id: 'p1',
  code: 'I10',
  name: I10.name,
  status: 'ACTIVE',
  startedOn: '2026-03-01',
  resolvedOn: null,
  ...overrides,
});
const apiError = (status, code) =>
  new ApiError({ statusCode: status, code, message: code });

test('the paths are the ones of the API', () => {
  assert.equal(
    patientHealthProblemsPath('p 1', {}),
    '/patients/p%201/problems',
  );
  assert.equal(
    patientHealthProblemsPath('p1', { page: 2 }),
    '/patients/p1/problems?page=2',
  );
  assert.equal(
    resolveHealthProblemPath('p1', 'q/2'),
    '/patients/p1/problems/q%2F2/resolve',
  );
});

test('a new form has no diagnosis and no day', () => {
  assert.deepEqual(newHealthProblemForm(), { diagnosis: null, startedOn: '' });
});

test('a diagnosis of the catalog is all a form needs', () => {
  assert.deepEqual(
    healthProblemFormErrors(
      { diagnosis: I10, startedOn: '' },
      { today: TODAY },
    ),
    {},
  );
});

test('a form without a diagnosis asks for one', () => {
  assert.deepEqual(
    healthProblemFormErrors(newHealthProblemForm(), { today: TODAY }),
    { diagnosis: 'Elige un diagnóstico del catálogo.' },
  );
});

test('a start day must be real, not in the future and not before the birth', () => {
  const errors = (startedOn, born) =>
    healthProblemFormErrors(
      { diagnosis: I10, startedOn },
      { today: TODAY, born },
    );
  assert.deepEqual(errors(TODAY), {});
  assert.deepEqual(errors('2026-03-01', '2026-03-01'), {});
  assert.deepEqual(errors('2026-02-30'), {
    startedOn: 'Ingresa una fecha válida.',
  });
  assert.deepEqual(errors('2026-12-21'), {
    startedOn: 'La fecha de inicio no puede ser futura.',
  });
  assert.deepEqual(errors('2026-02-28', '2026-03-01'), {
    startedOn: 'La fecha de inicio no puede ser anterior al nacimiento.',
  });
});

test('a start day with spaces is the same as none', () => {
  assert.deepEqual(
    healthProblemFormErrors(
      { diagnosis: I10, startedOn: '  ' },
      { today: TODAY },
    ),
    {},
  );
  assert.deepEqual(
    createHealthProblemInput({ diagnosis: I10, startedOn: '  ' }),
    { code: 'I10' },
  );
});

test('a write sends the code and the day only when there is one', () => {
  assert.deepEqual(
    createHealthProblemInput({ diagnosis: I10, startedOn: '2026-03-01' }),
    { code: 'I10', startedOn: '2026-03-01' },
  );
  assert.deepEqual(
    createHealthProblemInput({ diagnosis: I10, startedOn: '' }),
    {
      code: 'I10',
    },
  );
});

test('a resolution sends the day only when there is one', () => {
  assert.deepEqual(resolveHealthProblemInput(''), {});
  assert.deepEqual(resolveHealthProblemInput(' '), {});
  assert.deepEqual(resolveHealthProblemInput('2026-04-01'), {
    resolvedOn: '2026-04-01',
  });
});

test('a resolution day must be real, not future and not before the start', () => {
  assert.equal(resolutionError('', '2026-03-01', TODAY), null);
  assert.equal(resolutionError('2026-03-01', '2026-03-01', TODAY), null);
  assert.equal(resolutionError(TODAY, '2026-03-01', TODAY), null);
  assert.equal(
    resolutionError('2026-02-30', '2026-03-01', TODAY),
    'Ingresa una fecha válida.',
  );
  assert.equal(
    resolutionError('2026-12-21', '2026-03-01', TODAY),
    'La fecha de resolución no puede ser futura.',
  );
  assert.equal(
    resolutionError('2026-02-28', '2026-03-01', TODAY),
    'La fecha de resolución no puede ser anterior al inicio.',
  );
});

test('a problem is shown by its code and name, or only the code without a name', () => {
  assert.equal(
    problemLabel(problem()),
    'I10 · Hipertensión esencial (primaria)',
  );
  assert.equal(problemLabel(problem({ code: 'Z99.9', name: '' })), 'Z99.9');
});

test('the dates of a problem read day-month-year', () => {
  assert.equal(problemDates(problem()), 'Desde 01-03-2026');
  assert.equal(
    problemDates(problem({ status: 'RESOLVED', resolvedOn: '2026-04-05' })),
    'Desde 01-03-2026 · resuelto el 05-04-2026',
  );
});

test('the list splits into active and resolved keeping the order', () => {
  const a = problem({ id: 'a' });
  const b = problem({ id: 'b', status: 'RESOLVED', resolvedOn: '2026-04-05' });
  const c = problem({ id: 'c', code: 'E11.9' });
  assert.deepEqual(splitProblems([a, b, c]), { active: [a, c], resolved: [b] });
  assert.deepEqual(splitProblems([]), { active: [], resolved: [] });
});

test('"no active problems" is only said on the first page, where every active problem lives', () => {
  // Active problems always come first, so a later page holds resolved ones only:
  // saying there are no active problems there would be false.
  assert.equal(showsNoActiveNotice(1, 0), true);
  assert.equal(showsNoActiveNotice(1, 2), false);
  assert.equal(showsNoActiveNotice(2, 0), false);
  assert.equal(showsNoActiveNotice(3, 0), false);
});

test('a failed add says why, in Spanish', () => {
  assert.equal(
    saveHealthProblemFailureMessage(apiError(409, 'PATIENT_PASSIVE')),
    PASSIVE_REFUSAL_MESSAGE,
  );
  assert.equal(
    saveHealthProblemFailureMessage(apiError(409, 'PROBLEM_ALREADY_ACTIVE')),
    'Esta patología ya está activa en el paciente.',
  );
  assert.equal(
    saveHealthProblemFailureMessage(apiError(404, 'PATIENT_NOT_FOUND')),
    'No se encontró el paciente.',
  );
  assert.equal(
    saveHealthProblemFailureMessage(apiError(400, 'VALIDATION_FAILED')),
    'Revisa el diagnóstico y la fecha e inténtalo de nuevo.',
  );
  assert.equal(
    saveHealthProblemFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si la patología quedó guardada. Revisa la lista antes de intentarlo de nuevo.',
  );
  assert.equal(
    saveHealthProblemFailureMessage(new Error('boom')),
    'No se pudo guardar la patología. Inténtalo de nuevo.',
  );
});

test('a failed resolution says why, in Spanish', () => {
  assert.equal(
    resolveHealthProblemFailureMessage(apiError(409, 'PATIENT_PASSIVE')),
    PASSIVE_REFUSAL_MESSAGE,
  );
  assert.equal(
    resolveHealthProblemFailureMessage(
      apiError(409, 'PROBLEM_ALREADY_RESOLVED'),
    ),
    'Esta patología ya estaba resuelta. Actualiza la lista.',
  );
  assert.equal(
    resolveHealthProblemFailureMessage(apiError(404, 'PROBLEM_NOT_FOUND')),
    'No se encontró la patología.',
  );
  assert.equal(
    resolveHealthProblemFailureMessage(apiError(404, 'PATIENT_NOT_FOUND')),
    'No se encontró el paciente.',
  );
  assert.equal(
    resolveHealthProblemFailureMessage(apiError(400, 'VALIDATION_FAILED')),
    'Revisa la fecha de resolución e inténtalo de nuevo.',
  );
  assert.equal(
    resolveHealthProblemFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si la patología quedó resuelta. Revisa la lista antes de intentarlo de nuevo.',
  );
  assert.equal(
    resolveHealthProblemFailureMessage(new Error('boom')),
    'No se pudo resolver la patología. Inténtalo de nuevo.',
  );
});
