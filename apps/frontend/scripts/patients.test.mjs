import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PATIENT_SEARCH_MAX_LENGTH,
  createPatientFailureMessage,
  pageShown,
  pageSummary,
  patientListParams,
  patientsPath,
  SEX_OPTIONS,
  validatePatientForm,
} from '../src/lib/patients.ts';
import {
  ApiError,
  SessionUnavailableError,
  SubmissionUnconfirmedError,
} from '../src/lib/api-client.ts';

test('a list request carries the trimmed search and a page after the first', () => {
  assert.deepEqual(patientListParams('  ana  ', 1), { search: 'ana' });
  assert.deepEqual(patientListParams('ana', 3), { search: 'ana', page: 3 });
  assert.deepEqual(patientListParams('', 2), { page: 2 });
});

test('a blank search and the first page leave the request without parameters', () => {
  assert.deepEqual(patientListParams('', 1), {});
  assert.deepEqual(patientListParams('   ', 1), {});
});

test('a search is cut to the length the API accepts', () => {
  assert.equal(PATIENT_SEARCH_MAX_LENGTH, 100);
  const params = patientListParams(` ${'a'.repeat(150)} `, 1);
  assert.equal(params.search.length, 100);
  assert.equal(params.search, 'a'.repeat(100));
});

test('a page that is not a positive whole number counts as the first', () => {
  for (const page of [0, -4, 2.5, Number.NaN, Number.POSITIVE_INFINITY])
    assert.deepEqual(patientListParams('', page), {}, String(page));
});

test('the list path has no query string without parameters', () => {
  assert.equal(patientsPath({}), '/patients');
});

test('the list path encodes the search and keeps its order', () => {
  assert.equal(patientsPath({ search: 'ana' }), '/patients?search=ana');
  assert.equal(
    patientsPath({ search: 'ana', page: 2 }),
    '/patients?search=ana&page=2',
  );
  assert.equal(patientsPath({ page: 3 }), '/patients?page=3');
  assert.equal(
    patientsPath({ search: 'Peña & Co #1' }),
    '/patients?search=Pe%C3%B1a+%26+Co+%231',
  );
});

test('a page summary names the rows shown out of the total', () => {
  assert.deepEqual(pageSummary({ total: 45, page: 1, pageSize: 20 }, 20), {
    from: 1,
    to: 20,
    total: 45,
    page: 1,
    pageCount: 3,
    hasPrevious: false,
    hasNext: true,
  });
  assert.deepEqual(pageSummary({ total: 45, page: 2, pageSize: 20 }, 20), {
    from: 21,
    to: 40,
    total: 45,
    page: 2,
    pageCount: 3,
    hasPrevious: true,
    hasNext: true,
  });
  assert.deepEqual(pageSummary({ total: 45, page: 3, pageSize: 20 }, 5), {
    from: 41,
    to: 45,
    total: 45,
    page: 3,
    pageCount: 3,
    hasPrevious: true,
    hasNext: false,
  });
});

test('a page summary of an empty result has one page and no rows', () => {
  assert.deepEqual(pageSummary({ total: 0, page: 1, pageSize: 20 }, 0), {
    from: 0,
    to: 0,
    total: 0,
    page: 1,
    pageCount: 1,
    hasPrevious: false,
    hasNext: false,
  });
});

test('an exact multiple of the page size does not add an empty page', () => {
  const summary = pageSummary({ total: 40, page: 2, pageSize: 20 }, 20);
  assert.equal(summary.pageCount, 2);
  assert.equal(summary.hasNext, false);
});

const valid = {
  rut: '31.234.567-6',
  firstName: 'Ada',
  lastName: 'Lovelace',
  dateOfBirth: '1990-01-01',
  sex: 'FEMALE',
};

test('a complete form becomes the body of POST /patients, trimmed', () => {
  const result = validatePatientForm({
    rut: ' 31.234.567-6 ',
    firstName: '  Ada ',
    lastName: ' Lovelace  ',
    dateOfBirth: '1990-01-01',
    sex: 'FEMALE',
  });
  assert.deepEqual(result, { ok: true, input: valid });
});

test('the body never carries a simulated flag or a family', () => {
  const result = validatePatientForm({
    ...valid,
    isSimulated: false,
    familyId: '11111111-1111-4111-8111-111111111111',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.input).sort(), [
    'dateOfBirth',
    'firstName',
    'lastName',
    'rut',
    'sex',
  ]);
});

test('a blank field is refused with its own message, and all of them are reported', () => {
  const result = validatePatientForm({
    rut: '   ',
    firstName: '',
    lastName: '\t',
    dateOfBirth: '',
    sex: '',
  });
  assert.deepEqual(result, {
    ok: false,
    errors: {
      rut: 'Ingresa el RUT.',
      firstName: 'Ingresa los nombres.',
      lastName: 'Ingresa los apellidos.',
      dateOfBirth: 'Ingresa una fecha de nacimiento válida.',
      sex: 'Elige el sexo.',
    },
  });
});

test('the sex is one of the three the API accepts, with its Spanish label', () => {
  assert.deepEqual(SEX_OPTIONS, [
    { value: 'FEMALE', label: 'Femenino' },
    { value: 'MALE', label: 'Masculino' },
    { value: 'INDETERMINATE', label: 'Indeterminado' },
  ]);
  assert.deepEqual(validatePatientForm({ ...valid, sex: 'OTHER' }).errors, {
    sex: 'Elige el sexo.',
  });
});

test('only the fields that fail are reported', () => {
  const result = validatePatientForm({ ...valid, lastName: '' });
  assert.deepEqual(result, {
    ok: false,
    errors: { lastName: 'Ingresa los apellidos.' },
  });
});

test('a date must be a real calendar day written as year-month-day', () => {
  for (const dateOfBirth of [
    '1990-1-5',
    '31/12/1990',
    '1990-13-01',
    '1990-00-10',
    '1990-01-00',
    '1990-04-31',
    '1990-02-30',
    '2023-02-29',
    '1990-01-01T00:00:00Z',
    'ayer',
  ]) {
    const result = validatePatientForm({ ...valid, dateOfBirth });
    assert.equal(result.ok, false, dateOfBirth);
    assert.equal(
      result.errors.dateOfBirth,
      'Ingresa una fecha de nacimiento válida.',
      dateOfBirth,
    );
  }
});

test('the leap day of a leap year is a real date', () => {
  for (const dateOfBirth of ['2024-02-29', '2000-02-29'])
    assert.equal(
      validatePatientForm({ ...valid, dateOfBirth }).ok,
      true,
      dateOfBirth,
    );
  assert.equal(
    validatePatientForm({ ...valid, dateOfBirth: '1900-02-29' }).ok,
    false,
  );
});

const apiError = (statusCode, code) =>
  new ApiError({ statusCode, code, message: 'refused' });

test('a taken RUT is told apart from any other failure', () => {
  assert.equal(
    createPatientFailureMessage(apiError(409, 'PATIENT_RUT_TAKEN')),
    'Ya existe un paciente con ese RUT.',
  );
});

test('a write that may have taken effect tells the user to look before retrying', () => {
  assert.equal(
    createPatientFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si el paciente quedó registrado. Busca su RUT antes de intentarlo de nuevo.',
  );
});

test('a refused body asks for a review of the form', () => {
  assert.equal(
    createPatientFailureMessage(apiError(400, 'BAD_REQUEST')),
    'Revisa los datos del formulario e inténtalo de nuevo.',
  );
});

test('any other failure gets the generic message', () => {
  for (const error of [
    apiError(500, 'INTERNAL_SERVER_ERROR'),
    apiError(409, 'APPOINTMENT_SLOT_TAKEN'),
    new SessionUnavailableError(),
    new Error('boom'),
    undefined,
  ])
    assert.equal(
      createPatientFailureMessage(error),
      'No se pudo crear el paciente. Inténtalo de nuevo.',
      String(error),
    );
});

test('shows the page just read, whatever page was read before', () => {
  const current = { items: ['b'], meta: { total: 2, page: 2, pageSize: 1 } };
  const lastRead = {
    scope: 'a-list',
    page: { items: ['a'], meta: { total: 2, page: 1, pageSize: 1 } },
  };
  assert.equal(pageShown(current, lastRead, 'a-list'), current);
  assert.equal(pageShown(current, null, 'a-list'), current);
});

test('keeps showing the last page read of the same list while the next has none', () => {
  const lastRead = {
    scope: 'a-list',
    page: { items: ['a'], meta: { total: 2, page: 1, pageSize: 1 } },
  };
  assert.equal(pageShown(undefined, lastRead, 'a-list'), lastRead.page);
});

test("never shows the page read of another list, such as another patient's", () => {
  const lastRead = {
    scope: 'a-list',
    page: { items: ['a'], meta: { total: 2, page: 1, pageSize: 1 } },
  };
  assert.equal(pageShown(undefined, lastRead, 'another-list'), null);
});

test('shows nothing before any page was read', () => {
  assert.equal(pageShown(undefined, null, 'a-list'), null);
});
