import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assignVaccineInput,
  newVaccineForm,
  plannedLabel,
  registerVaccineInput,
  searchVaccines,
  vaccineFormErrors,
  writtenVaccine,
} from '../src/lib/vaccines.ts';

const vaccine = (code, name, terms = '') => ({
  code,
  name,
  when: 'Cuando corresponda',
  terms,
});
const catalog = [
  vaccine('BCG', 'BCG', 'tuberculosis'),
  vaccine('PCV', 'Neumocócica conjugada', 'neumococo'),
  vaccine('PPSV23', 'Neumocócica polisacárida 23 valente', 'adulto mayor'),
];
const codes = (text) => searchVaccines(catalog, text).map(({ code }) => code);
const around = { today: '2026-03-10', born: '2020-05-02' };
const chosen = { vaccine: catalog[0], action: 'register', date: '2026-03-01' };

test('the catalogue is searched by code, name and other names, accents aside', () => {
  assert.deepEqual(codes(''), ['BCG', 'PCV', 'PPSV23']);
  assert.deepEqual(codes('neumococica'), ['PCV', 'PPSV23']);
  assert.deepEqual(codes('adulto neumo'), ['PPSV23']);
  assert.deepEqual(codes('TUBERCULOSIS'), ['BCG']);
  assert.deepEqual(codes('ppsv'), ['PPSV23']);
  assert.deepEqual(codes('rabia'), []);
});

test('what is typed is offered as written only when the catalogue does not have it', () => {
  assert.deepEqual(writtenVaccine('  Antirrábica ', catalog), {
    code: 'Antirrábica',
    name: 'Antirrábica',
    when: '',
    terms: '',
  });
  assert.equal(writtenVaccine('bcg', catalog), null);
  assert.equal(writtenVaccine('neumococica conjugada', catalog), null);
  assert.equal(writtenVaccine('a', catalog), null);
  assert.equal(writtenVaccine('x'.repeat(121), catalog), null);
});

test('a dose needs its vaccine and a day between the birth and today', () => {
  assert.deepEqual(vaccineFormErrors(chosen, around), {});
  assert.deepEqual(
    vaccineFormErrors({ ...newVaccineForm(), action: 'register' }, around),
    {
      vaccine: 'Elige una vacuna.',
      date: 'Indica la fecha de administración.',
    },
  );
  assert.deepEqual(
    vaccineFormErrors({ ...chosen, date: '2026-03-11' }, around),
    { date: 'La fecha no puede ser futura.' },
  );
  assert.deepEqual(
    vaccineFormErrors({ ...chosen, date: '2020-05-01' }, around),
    { date: 'La fecha no puede ser anterior al nacimiento.' },
  );
});

test('an assigned vaccine may have no day, or a later one, but none before the birth', () => {
  const assign = { ...chosen, action: 'assign' };
  assert.deepEqual(vaccineFormErrors({ ...assign, date: '' }, around), {});
  assert.deepEqual(
    vaccineFormErrors({ ...assign, date: '2027-01-01' }, around),
    {},
  );
  assert.deepEqual(
    vaccineFormErrors({ ...assign, date: '2020-05-01' }, around),
    { date: 'La fecha no puede ser anterior al nacimiento.' },
  );
});

test('the requests send the code, and the planned day only when there is one', () => {
  assert.deepEqual(registerVaccineInput(chosen), {
    vaccineCode: 'BCG',
    dateAdministered: '2026-03-01',
  });
  assert.deepEqual(assignVaccineInput({ ...chosen, date: '' }), {
    vaccineCode: 'BCG',
  });
  assert.deepEqual(assignVaccineInput(chosen), {
    vaccineCode: 'BCG',
    plannedOn: '2026-03-01',
  });
});

test('a pending vaccine says when it is planned, if it is', () => {
  assert.equal(plannedLabel(null), 'Sin fecha prevista');
  assert.equal(plannedLabel('2026-04-05'), 'Prevista el 05-04-2026');
});
