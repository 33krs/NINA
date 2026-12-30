import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  doseAgeLabel,
  doseStatusLabel,
  doseTitle,
  scheduleFailureMessage,
  scheduleNote,
  scheduleSummary,
  splitSchedule,
  vaccinationSchedulePath,
} from '../src/lib/vaccination-schedule.ts';

const dose = (over = {}) => ({
  code: 'HEXAVALENT',
  name: 'Hexavalente',
  dose: 1,
  ageMonths: 2,
  dueOn: '2026-03-15',
  status: 'UPCOMING',
  administeredOn: null,
  ...over,
});
const schedule = (doses, over = {}) => ({
  applies: true,
  premature: false,
  doses,
  ...over,
});

test('the calendar is read from the route of the patient', () => {
  assert.equal(
    vaccinationSchedulePath('abc-123'),
    '/patients/abc-123/vaccination-schedule',
  );
});

test('an age in months reads as at birth, months, or years and months', () => {
  assert.equal(doseAgeLabel(0), 'Al nacer');
  assert.equal(doseAgeLabel(1), '1 mes');
  assert.equal(doseAgeLabel(2), '2 meses');
  assert.equal(doseAgeLabel(12), '1 año');
  assert.equal(doseAgeLabel(18), '1 año y 6 meses');
  assert.equal(doseAgeLabel(24), '2 años');
  assert.equal(doseAgeLabel(36), '3 años');
});

test('a dose is titled with its vaccine and its number', () => {
  assert.equal(doseTitle(dose({ dose: 3 })), 'Hexavalente, dosis 3');
});

test('each status says what it means with the day that matters', () => {
  assert.equal(
    doseStatusLabel(dose({ status: 'DONE', administeredOn: '2026-03-20' })),
    'Aplicada el 20-03-2026',
  );
  assert.equal(
    doseStatusLabel(dose({ status: 'UPCOMING' })),
    'Próxima: desde el 15-03-2026',
  );
  assert.equal(
    doseStatusLabel(dose({ status: 'DUE' })),
    'Corresponde desde el 15-03-2026',
  );
  assert.equal(
    doseStatusLabel(dose({ status: 'OVERDUE' })),
    'Vencida: correspondía el 15-03-2026',
  );
});

test('the summary counts the overdue and due doses and names the next one', () => {
  const doses = [
    dose({ status: 'OVERDUE', dose: 1 }),
    dose({ status: 'OVERDUE', code: 'PCV', name: 'Neumocócica conjugada' }),
    dose({ status: 'DUE', code: 'MENB', name: 'Meningocócica B' }),
    dose({
      status: 'DONE',
      code: 'BCG',
      name: 'BCG',
      administeredOn: '2026-01-02',
    }),
    dose({ status: 'UPCOMING', dose: 2, dueOn: '2026-05-15' }),
    dose({ status: 'UPCOMING', dose: 3, dueOn: '2026-07-15' }),
  ];
  assert.equal(
    scheduleSummary(schedule(doses)),
    '2 dosis vencidas · 1 dosis corresponde ahora · Próxima: Hexavalente, dosis 2, el 15-05-2026',
  );
});

test('one overdue dose is said in the singular, and several due ones in the plural', () => {
  assert.equal(
    scheduleSummary(schedule([dose({ status: 'OVERDUE' })])),
    '1 dosis vencida',
  );
  assert.equal(
    scheduleSummary(
      schedule([dose({ status: 'DUE' }), dose({ status: 'DUE', code: 'PCV' })]),
    ),
    '2 dosis corresponden ahora',
  );
});

test('a deferred dose says it waits for the weight of 2000 g', () => {
  assert.equal(
    doseStatusLabel(
      dose({
        status: 'DEFERRED',
        code: 'BCG',
        name: 'BCG',
        ageMonths: 0,
        dueOn: '2026-01-15',
      }),
    ),
    'Aplazada: se aplica al alcanzar los 2000 g',
  );
});

test('the summary counts a deferred dose after the overdue and due ones', () => {
  const doses = [
    dose({ status: 'OVERDUE', dose: 1 }),
    dose({ status: 'DUE', code: 'MENB', name: 'Meningocócica B' }),
    dose({ status: 'DEFERRED', code: 'BCG', name: 'BCG', ageMonths: 0 }),
    dose({ status: 'UPCOMING', dose: 2, dueOn: '2026-05-15' }),
  ];
  assert.equal(
    scheduleSummary(schedule(doses)),
    '1 dosis vencida · 1 dosis corresponde ahora · 1 dosis aplazada por el peso al nacer · Próxima: Hexavalente, dosis 2, el 15-05-2026',
  );
});

test('a deferred dose keeps the patient from reading as up to date or complete', () => {
  const deferred = dose({ status: 'DEFERRED', code: 'BCG', name: 'BCG' });
  assert.equal(
    scheduleSummary(
      schedule([
        deferred,
        dose({ status: 'UPCOMING', dose: 2, dueOn: '2026-05-15' }),
      ]),
    ),
    '1 dosis aplazada por el peso al nacer · Próxima: Hexavalente, dosis 2, el 15-05-2026',
  );
  assert.equal(
    scheduleSummary(schedule([deferred])),
    '1 dosis aplazada por el peso al nacer',
  );
  assert.equal(
    scheduleSummary(
      schedule([deferred, dose({ status: 'DEFERRED', code: 'X' })]),
    ),
    '2 dosis aplazadas por el peso al nacer',
  );
});

test('a lapsed dose says its window passed and the hexavalent goes on', () => {
  assert.equal(
    doseStatusLabel(
      dose({
        status: 'LAPSED',
        code: 'HEPB',
        name: 'Hepatitis B',
        ageMonths: 0,
        dueOn: '2026-01-15',
      }),
    ),
    'Ya no corresponde: pasaron más de 7 días del nacimiento; se sigue con la hexavalente',
  );
});

test('the summary does not count a lapsed dose: it is neither pending nor a gap', () => {
  const lapsed = dose({
    status: 'LAPSED',
    code: 'HEPB',
    name: 'Hepatitis B',
    ageMonths: 0,
  });
  const next = dose({ status: 'UPCOMING', dose: 2, dueOn: '2026-05-15' });
  assert.equal(
    scheduleSummary(schedule([lapsed, next])),
    'Al día · Próxima: Hexavalente, dosis 2, el 15-05-2026',
  );
  assert.equal(
    scheduleSummary(
      schedule([
        lapsed,
        dose({ status: 'DONE', administeredOn: '2026-03-20' }),
      ]),
    ),
    'Calendario completo',
  );
  assert.equal(scheduleSummary(schedule([lapsed])), 'Calendario completo');
  assert.equal(
    scheduleSummary(
      schedule([lapsed, dose({ status: 'OVERDUE', dose: 1 }), next]),
    ),
    '1 dosis vencida · Próxima: Hexavalente, dosis 2, el 15-05-2026',
  );
  assert.equal(
    scheduleSummary(
      schedule([
        lapsed,
        dose({ status: 'DEFERRED', code: 'BCG', name: 'BCG', ageMonths: 0 }),
      ]),
    ),
    '1 dosis aplazada por el peso al nacer',
  );
});

test('with nothing overdue or due the patient is up to date, with the next dose', () => {
  assert.equal(
    scheduleSummary(
      schedule([
        dose({ status: 'DONE', administeredOn: '2026-03-20' }),
        dose({ status: 'UPCOMING', dose: 2, dueOn: '2026-05-15' }),
      ]),
    ),
    'Al día · Próxima: Hexavalente, dosis 2, el 15-05-2026',
  );
});

test('with every dose done the calendar is complete', () => {
  assert.equal(
    scheduleSummary(
      schedule([dose({ status: 'DONE', administeredOn: '2026-03-20' })]),
    ),
    'Calendario completo',
  );
});

test('the note says the ages count from birth, and the extra dose of a premature patient', () => {
  assert.equal(
    scheduleNote(schedule([])),
    'Las edades se cuentan desde el nacimiento.',
  );
  assert.equal(
    scheduleNote(schedule([], { premature: true })),
    'Las edades se cuentan desde el nacimiento, también en un prematuro. Por ser prematuro, el calendario incluye una dosis adicional de neumocócica a los 6 meses.',
  );
});

test('a failure says the calendar could not be loaded', () => {
  assert.equal(
    scheduleFailureMessage(),
    'No se pudo cargar el calendario de vacunación.',
  );
});

test('in view: what is overdue, due or deferred and the next date; the rest is folded', () => {
  const dose = (code, status, dueOn) => ({ code, dose: 1, status, dueOn });
  const doses = [
    dose('A', 'DONE', '2026-01-01'),
    dose('B', 'LAPSED', '2026-01-01'),
    dose('C', 'OVERDUE', '2026-01-01'),
    dose('D', 'DEFERRED', '2026-01-01'),
    dose('E', 'DUE', '2026-03-01'),
    dose('F', 'UPCOMING', '2026-05-01'),
    dose('G', 'UPCOMING', '2026-05-01'),
    dose('H', 'UPCOMING', '2026-07-01'),
  ];
  const { inView, folded } = splitSchedule(doses);
  assert.deepEqual(
    inView.map(({ code }) => code),
    ['C', 'D', 'E', 'F', 'G'],
  );
  assert.deepEqual(
    folded.map(({ code }) => code),
    ['A', 'B', 'H'],
  );
});

test('with nothing left to give, the whole calendar is folded', () => {
  const doses = [{ code: 'A', status: 'DONE', dueOn: '2026-01-01' }];
  assert.deepEqual(splitSchedule(doses), { inView: [], folded: doses });
});
