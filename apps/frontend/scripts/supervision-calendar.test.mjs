import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  closedControlsLine,
  controlStatusLabel,
  supervisionCalendarPath,
  supervisionNote,
  supervisionSummary,
  visibleControls,
} from '../src/lib/supervision-calendar.ts';
import { queryKeys } from '../src/lib/query-keys.ts';

const PATIENT = '44444444-4444-4444-8444-444444444444';
const control = (over = {}) => ({
  code: 'CONTROL_2M',
  name: 'Control de salud infantil de los 2 meses',
  kind: 'CONTROL',
  periodFrom: '2026-03-08',
  periodTo: '2026-03-25',
  lateTo: '2026-04-04',
  status: 'UPCOMING',
  ...over,
});
const calendar = (controls, over = {}) => ({
  applies: true,
  controls,
  ...over,
});

test('the calendar is read from the route of the patient and cached under its detail', () => {
  assert.equal(
    supervisionCalendarPath(PATIENT),
    `/patients/${PATIENT}/supervision-calendar`,
  );
  const key = queryKeys.supervision.calendar(PATIENT);
  const detail = queryKeys.patients.detail(PATIENT);
  assert.deepEqual(key.slice(0, detail.length), detail);
  assert.notDeepEqual(key, queryKeys.immunizations.schedule(PATIENT));
});

test('a status says where the day is against the periods, with the days that matter', () => {
  assert.equal(
    controlStatusLabel(control({ status: 'UPCOMING' })),
    'Del 08-03-2026 al 25-03-2026',
  );
  assert.equal(
    controlStatusLabel(control({ status: 'IN_PERIOD' })),
    'Corresponde ahora, hasta el 25-03-2026 (tardío, hasta el 04-04-2026)',
  );
  assert.equal(
    controlStatusLabel(control({ status: 'LATE' })),
    'En período tardío, hasta el 04-04-2026',
  );
  assert.equal(
    controlStatusLabel(control({ status: 'CLOSED' })),
    'Período cerrado el 04-04-2026',
  );
});

test('a control with one period has no late days to say', () => {
  const nutrition = control({
    kind: 'NUTRITION',
    periodFrom: '2026-06-15',
    periodTo: '2026-07-14',
    lateTo: null,
  });
  assert.equal(
    controlStatusLabel({ ...nutrition, status: 'IN_PERIOD' }),
    'Corresponde ahora, hasta el 14-07-2026',
  );
  assert.equal(
    controlStatusLabel({ ...nutrition, status: 'CLOSED' }),
    'Período cerrado el 14-07-2026',
  );
});

test('the list shows what corresponds now and the next three, in age order, and not the closed ones', () => {
  const controls = [
    control({ code: 'A', status: 'CLOSED' }),
    control({ code: 'B', status: 'LATE' }),
    control({ code: 'C', status: 'IN_PERIOD' }),
    control({ code: 'D', status: 'UPCOMING' }),
    control({ code: 'E', status: 'UPCOMING' }),
    control({ code: 'F', status: 'UPCOMING' }),
    control({ code: 'G', status: 'UPCOMING' }),
    control({ code: 'H', status: 'UPCOMING' }),
  ];
  assert.deepEqual(
    visibleControls(calendar(controls)).map((c) => c.code),
    ['B', 'C', 'D', 'E', 'F'],
  );
  assert.deepEqual(visibleControls(calendar([])), []);
});

test('the closed periods are counted, never called a gap', () => {
  const closed = control({ status: 'CLOSED' });
  assert.equal(closedControlsLine(calendar([control()])), null);
  assert.equal(
    closedControlsLine(calendar([closed, control()])),
    '1 control de una edad anterior: aún no se registra si se hizo',
  );
  assert.equal(
    closedControlsLine(calendar([closed, closed, closed])),
    '3 controles de edades anteriores: aún no se registra si se hicieron',
  );
});

test('the summary says what corresponds now, what is late and the next control', () => {
  const doing = control({
    name: 'Consulta nutricional de los 5 meses',
    status: 'IN_PERIOD',
  });
  const late = control({
    name: 'Control de salud infantil de los 4 meses',
    status: 'LATE',
  });
  const next = control({
    name: 'Control de salud infantil de los 6 meses',
    periodFrom: '2026-07-05',
    status: 'UPCOMING',
  });
  assert.equal(
    supervisionSummary(calendar([late, doing, next])),
    'Corresponde ahora: Consulta nutricional de los 5 meses · En período tardío: Control de salud infantil de los 4 meses · Próximo: Control de salud infantil de los 6 meses, desde el 05-07-2026',
  );
  assert.equal(
    supervisionSummary(
      calendar([doing, control({ name: 'Otro control', status: 'IN_PERIOD' })]),
    ),
    'Corresponde ahora: Consulta nutricional de los 5 meses; Otro control',
  );
});

test('with nothing in its periods the summary says so and gives the next control', () => {
  const next = control({ periodFrom: '2026-07-05', status: 'UPCOMING' });
  assert.equal(
    supervisionSummary(calendar([control({ status: 'CLOSED' }), next])),
    'Ningún control corresponde ahora · Próximo: Control de salud infantil de los 2 meses, desde el 05-07-2026',
  );
  assert.equal(
    supervisionSummary(calendar([control({ status: 'CLOSED' })])),
    'Ningún control corresponde ahora',
  );
});

test('the note says that the periods count from birth and that nothing is recorded yet', () => {
  assert.equal(
    supervisionNote(),
    'Los períodos se cuentan desde el nacimiento, también en un prematuro. La ficha todavía no registra qué controles se hicieron: solo muestra cuáles corresponden por edad.',
  );
});
