import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ageText,
  listSearch,
  PATIENT_SEARCH_MAX_LENGTH,
  createPatientFailureMessage,
  pageShown,
  pageSummary,
  patientListParams,
  patientsPath,
  EMPTY_PATIENT_FORM,
  asksBirthData,
  IDENTIFICATION_OPTIONS,
  patientLabel,
  patientIdentification,
  SEX_OPTIONS,
  sexLabel,
  validatePatientForm,
  withDateOfBirth,
} from '../src/lib/patients.ts';
import {
  ApiError,
  SessionUnavailableError,
  SubmissionUnconfirmedError,
} from '../src/lib/api-client.ts';

test('the list holds every patient until there is enough text to search', () => {
  // Blank, or one character: the whole list, at once.
  assert.equal(listSearch('', null), '');
  assert.equal(listSearch(' a ', null), '');
  // Enough to search: nothing is asked until the typing rests.
  assert.equal(listSearch('an', null), null);
  assert.equal(listSearch('an', 'an'), 'an');
});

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
  healthInsurance: 'ISAPRE',
};

test('a complete form becomes the body of POST /patients, trimmed', () => {
  const result = validatePatientForm({
    rut: ' 31.234.567-6 ',
    firstName: '  Ada ',
    lastName: ' Lovelace  ',
    dateOfBirth: '1990-01-01',
    sex: 'FEMALE',
    healthInsurance: 'ISAPRE',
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
    'healthInsurance',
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
    healthInsurance: '',
  });
  assert.deepEqual(result, {
    ok: false,
    errors: {
      rut: 'Ingresa el RUT.',
      firstName: 'Ingresa los nombres.',
      lastName: 'Ingresa los apellidos.',
      dateOfBirth: 'Ingresa una fecha de nacimiento válida.',
      sex: 'Elige el sexo.',
      healthInsurance: 'Elige la previsión.',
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

test('a write that may have taken effect tells the user to look for the patient before retrying, with or without RUN', () => {
  assert.equal(
    createPatientFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si el paciente quedó registrado. Búscalo antes de intentarlo de nuevo.',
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

const MOTHER = '5e2b7a1c-0f3d-4b8a-9c6e-1d2f3a4b5c6d';
const names = {
  firstName: 'Ana',
  lastName: 'Muñoz',
  dateOfBirth: '2026-03-01',
  sex: 'FEMALE',
  healthInsurance: 'NONE',
};

test('the form starts as a RUN patient with every field empty', () => {
  assert.deepEqual(EMPTY_PATIENT_FORM, {
    identificationType: 'RUN',
    rut: '',
    motherId: '',
    motherByHand: false,
    motherName: '',
    motherRut: '',
    foreignDocumentNumber: '',
    foreignDocumentCountry: '',
    firstName: '',
    lastName: '',
    dateOfBirth: '',
    sex: '',
    healthInsurance: '',
    fonasaTier: '',
    gestationalWeeksAtBirth: '',
    gestationalDaysAtBirth: '',
    birthWeightGrams: '',
  });
  assert.deepEqual(
    IDENTIFICATION_OPTIONS.map((option) => [option.value, option.label]),
    [
      ['RUN', 'Con RUN'],
      ['NEWBORN_NO_RUN', 'Recién nacido sin RUN'],
      ['FOREIGN_NO_RUN', 'Extranjero sin RUN'],
    ],
  );
});

test('a RUN patient sends the same body as before, ignoring the fields of the other types', () => {
  const result = validatePatientForm({
    ...EMPTY_PATIENT_FORM,
    ...valid,
    motherId: MOTHER,
    foreignDocumentNumber: 'AB1',
    foreignDocumentCountry: 'PE',
  });
  assert.deepEqual(result, { ok: true, input: valid });
});

test('a newborn without RUN sends the type and the mother, and no RUT', () => {
  const result = validatePatientForm({
    ...EMPTY_PATIENT_FORM,
    ...names,
    identificationType: 'NEWBORN_NO_RUN',
    rut: '11.111.111-1',
    motherId: MOTHER,
  });
  assert.deepEqual(result, {
    ok: true,
    input: { identificationType: 'NEWBORN_NO_RUN', motherId: MOTHER, ...names },
  });
});

test('a mother written by hand sends her name and RUT instead of a patient', () => {
  const base = {
    ...EMPTY_PATIENT_FORM,
    ...names,
    identificationType: 'NEWBORN_NO_RUN',
    motherByHand: true,
    motherId: MOTHER,
  };
  assert.deepEqual(
    validatePatientForm({
      ...base,
      motherName: ' Rosa Quispe ',
      motherRut: ' 22.222.222-2 ',
    }),
    {
      ok: true,
      input: {
        identificationType: 'NEWBORN_NO_RUN',
        motherName: 'Rosa Quispe',
        motherRut: '22.222.222-2',
        ...names,
      },
    },
  );
  assert.deepEqual(validatePatientForm(base).errors, {
    motherName: 'Ingresa el nombre de la madre.',
    motherRut: 'Ingresa el RUT de la madre.',
  });
});

test('birth data is asked for until the second birthday', () => {
  const today = '2026-12-27';
  for (const [born, asked] of [
    ['2026-12-27', true],
    ['2024-12-28', true],
    ['2024-12-27', false],
    ['1990-01-01', false],
    ['2026-12-28', false],
    ['', false],
    ['2026-02-30', false],
  ])
    assert.equal(asksBirthData(born, today), asked, born);
  assert.equal(asksBirthData('2024-02-29', '2026-02-28'), true);
  assert.equal(asksBirthData('2024-02-29', '2026-03-01'), false);
});

test("a day of birth that is not a small child's drops the birth data", () => {
  const baby = {
    ...EMPTY_PATIENT_FORM,
    firstName: 'Ana',
    dateOfBirth: '2026-12-01',
    identificationType: 'NEWBORN_NO_RUN',
    motherByHand: true,
    motherName: 'Rosa',
    motherRut: '1-9',
    gestationalWeeksAtBirth: '38',
    gestationalDaysAtBirth: '0',
    birthWeightGrams: '3000',
  };
  assert.deepEqual(withDateOfBirth(baby, '2026-12-02', '2026-12-27'), {
    ...baby,
    dateOfBirth: '2026-12-02',
  });
  assert.deepEqual(withDateOfBirth(baby, '1990-01-01', '2026-12-27'), {
    ...EMPTY_PATIENT_FORM,
    firstName: 'Ana',
    dateOfBirth: '1990-01-01',
  });
  // A foreigner stays one at any age.
  assert.equal(
    withDateOfBirth(
      { ...EMPTY_PATIENT_FORM, identificationType: 'FOREIGN_NO_RUN' },
      '1990-01-01',
      '2026-12-27',
    ).identificationType,
    'FOREIGN_NO_RUN',
  );
});

test('a newborn without a chosen mother is refused', () => {
  const result = validatePatientForm({
    ...EMPTY_PATIENT_FORM,
    ...names,
    identificationType: 'NEWBORN_NO_RUN',
  });
  assert.deepEqual(result, {
    ok: false,
    errors: { motherId: 'Elige a la madre.' },
  });
});

test('a foreigner sends the trimmed document and its country in capitals', () => {
  const result = validatePatientForm({
    ...EMPTY_PATIENT_FORM,
    ...names,
    identificationType: 'FOREIGN_NO_RUN',
    foreignDocumentNumber: '  AB123456 ',
    foreignDocumentCountry: ' pe ',
  });
  assert.deepEqual(result, {
    ok: true,
    input: {
      identificationType: 'FOREIGN_NO_RUN',
      foreignDocumentNumber: 'AB123456',
      foreignDocumentCountry: 'PE',
      ...names,
    },
  });
});

test('a foreigner needs a document of at most 30 characters and a two-letter country', () => {
  const base = {
    ...EMPTY_PATIENT_FORM,
    ...names,
    identificationType: 'FOREIGN_NO_RUN',
  };
  assert.deepEqual(validatePatientForm(base).errors, {
    foreignDocumentNumber: 'Ingresa el número de documento.',
    foreignDocumentCountry:
      'Ingresa el país del documento con dos letras, por ejemplo PE.',
  });
  assert.deepEqual(
    validatePatientForm({
      ...base,
      foreignDocumentNumber: 'x'.repeat(31),
      foreignDocumentCountry: 'PER',
    }).errors,
    {
      foreignDocumentNumber: 'El documento tiene como máximo 30 caracteres.',
      foreignDocumentCountry:
        'Ingresa el país del documento con dos letras, por ejemplo PE.',
    },
  );
});

test('each patient shows the identification of its type', () => {
  const patient = {
    rut: null,
    motherId: null,
    foreignDocumentNumber: null,
    foreignDocumentCountry: null,
  };
  assert.equal(
    patientIdentification({
      ...patient,
      identificationType: 'RUN',
      rut: '11.111.111-1',
    }),
    'RUT 11.111.111-1',
  );
  assert.equal(
    patientIdentification({
      ...patient,
      identificationType: 'NEWBORN_NO_RUN',
      motherId: MOTHER,
    }),
    'Recién nacido sin RUN',
  );
  assert.equal(
    patientIdentification({
      ...patient,
      identificationType: 'FOREIGN_NO_RUN',
      foreignDocumentNumber: 'AB123456',
      foreignDocumentCountry: 'PE',
    }),
    'Extranjero sin RUN · documento AB123456 (PE)',
  );
});

test('a sex is shown by its label, and a missing one as not recorded', () => {
  assert.equal(sexLabel('MALE'), 'Masculino');
  assert.equal(sexLabel(null), 'Sin registrar');
});

test('a repeated foreign document and a refused mother have their own messages', () => {
  assert.equal(
    createPatientFailureMessage(apiError(409, 'PATIENT_DOCUMENT_TAKEN')),
    'Ya existe un paciente con ese documento extranjero.',
  );
  assert.equal(
    createPatientFailureMessage(apiError(400, 'INVALID_MOTHER_REFERENCE')),
    'La madre elegida no es un paciente simulado registrado.',
  );
});

test('a patient is offered by name and identifier, and marked when passive', () => {
  const mother = {
    firstName: 'Ana',
    lastName: 'Pérez',
    identificationType: 'RUN',
    rut: '11.111.111-1',
    motherId: null,
    foreignDocumentNumber: null,
    foreignDocumentCountry: null,
  };
  assert.equal(
    patientLabel({ ...mother, status: 'ACTIVE' }),
    'Pérez, Ana · RUT 11.111.111-1',
  );
  assert.equal(
    patientLabel({ ...mother, status: 'PASSIVE' }),
    'Pérez, Ana · RUT 11.111.111-1 · Pasivo',
  );
});

test('an age is told in months under two years, and turns on the day', () => {
  const on = (born, today) => ageText(`${born}T00:00:00.000Z`, today);
  assert.equal(on('2026-12-01', '2026-12-27'), 'Menos de 1 mes');
  assert.equal(on('2026-11-27', '2026-12-27'), '1 mes');
  assert.equal(on('2024-12-28', '2026-12-27'), '23 meses');
  assert.equal(on('2024-12-27', '2026-12-27'), '2 años');
  assert.equal(on('1990-12-28', '2026-12-27'), '35 años');
});
