import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canRecordControl,
  canRecordSupervision,
  controlStatusLabel,
  doneControls,
  doneControlsLine,
  recordHint,
  supervisionCalendarPath,
  supervisionNote,
  supervisionSummary,
  unrecordedControls,
  unrecordedControlsLine,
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
  performedOn: null,
  timing: null,
  ...over,
});
const calendar = (controls, over = {}) => ({
  applies: true,
  controls,
  ...over,
});

test('the calendar is read from the route of the patient and cached under its health controls, so a new record refreshes it', () => {
  assert.equal(
    supervisionCalendarPath(PATIENT),
    `/patients/${PATIENT}/supervision-calendar`,
  );
  const key = queryKeys.supervision.calendar(PATIENT);
  const detail = queryKeys.patients.detail(PATIENT);
  const records = queryKeys.healthControls.all(PATIENT);
  assert.deepEqual(key.slice(0, detail.length), detail);
  assert.deepEqual(key.slice(0, records.length), records);
  assert.notDeepEqual(key, queryKeys.immunizations.schedule(PATIENT));
  // The controls offered are apart: a record does not refetch them.
  assert.notDeepEqual(
    queryKeys.healthControls.available(PATIENT).slice(0, records.length),
    records,
  );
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
    controlStatusLabel(control({ status: 'NOT_RECORDED' })),
    'Sin registro, período cerrado el 04-04-2026',
  );
});

test('a done control says the day it was done and whether that was in its ideal period', () => {
  assert.equal(
    controlStatusLabel(
      control({ status: 'DONE', performedOn: '2026-03-09', timing: 'IDEAL' }),
    ),
    'Hecho el 09-03-2026, dentro del período ideal',
  );
  assert.equal(
    controlStatusLabel(
      control({ status: 'DONE', performedOn: '2026-04-01', timing: 'LATE' }),
    ),
    'Hecho el 01-04-2026, después del período ideal',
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
    controlStatusLabel({ ...nutrition, status: 'NOT_RECORDED' }),
    'Sin registro, período cerrado el 14-07-2026',
  );
});

test('the list shows what corresponds now and the next three, in age order, and neither the done ones nor the ones without a record', () => {
  const controls = [
    control({ code: 'A', status: 'NOT_RECORDED' }),
    control({ code: 'Z', status: 'DONE', performedOn: '2026-03-09' }),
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

test('the controls without a record and the done ones are told apart, in age order, and counted', () => {
  const without = control({ code: 'A', status: 'NOT_RECORDED' });
  const done = control({
    code: 'B',
    status: 'DONE',
    performedOn: '2026-03-09',
    timing: 'IDEAL',
  });
  const mixed = calendar([without, done, control({ code: 'C' }), done]);

  assert.deepEqual(
    unrecordedControls(mixed).map((c) => c.code),
    ['A'],
  );
  assert.deepEqual(
    doneControls(mixed).map((c) => c.code),
    ['B', 'B'],
  );
  assert.equal(unrecordedControlsLine(calendar([control()])), null);
  assert.equal(
    unrecordedControlsLine(calendar([without])),
    '1 control de una edad anterior sin registro',
  );
  assert.equal(
    unrecordedControlsLine(calendar([without, without, without])),
    '3 controles de edades anteriores sin registro',
  );
  assert.equal(doneControlsLine(calendar([control()])), null);
  assert.equal(doneControlsLine(calendar([done])), '1 control hecho');
  assert.equal(doneControlsLine(calendar([done, done])), '2 controles hechos');
});

test('a control can be recorded from the day its period starts, never before', () => {
  for (const [status, expected] of [
    ['UPCOMING', false],
    ['IN_PERIOD', true],
    ['LATE', true],
    ['NOT_RECORDED', true],
    ['DONE', false],
  ]) {
    assert.equal(canRecordControl(control({ status })), expected, status);
  }
});

test('the hint says the days that can be recorded: from its first day to the end of its last period', () => {
  assert.equal(
    recordHint(control()),
    'La fecha debe estar entre el 08-03-2026 y el 04-04-2026, los períodos de este control, y no ser futura.',
  );
  assert.equal(
    recordHint(control({ periodTo: '2026-07-14', lateTo: null })),
    'La fecha debe estar entre el 08-03-2026 y el 14-07-2026, los períodos de este control, y no ser futura.',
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
    supervisionSummary(calendar([control({ status: 'NOT_RECORDED' }), next])),
    'Ningún control pendiente ahora · Próximo: Control de salud infantil de los 2 meses, desde el 05-07-2026',
  );
  assert.equal(
    supervisionSummary(calendar([control({ status: 'NOT_RECORDED' })])),
    'Ningún control pendiente ahora',
  );
});

test('a control that is done no longer corresponds now, nor is it late', () => {
  const done = control({
    name: 'Control de salud infantil de los 2 meses',
    status: 'DONE',
    performedOn: '2026-03-09',
    timing: 'IDEAL',
  });
  const next = control({
    name: 'Control de salud infantil de los 3 meses',
    periodFrom: '2026-04-05',
    status: 'UPCOMING',
  });
  assert.equal(
    supervisionSummary(calendar([done, next])),
    'Ningún control pendiente ahora · Próximo: Control de salud infantil de los 3 meses, desde el 05-04-2026',
  );
});

test('the note says that the periods count from birth and that only what is recorded counts as done', () => {
  assert.equal(
    supervisionNote(),
    'Los períodos se cuentan desde el nacimiento, también en un prematuro. Un control figura como hecho cuando se registra su fecha; sin registro, la ficha no sabe si se hizo.',
  );
});

test('the action to record is shown only when the patient is offered the control that records it, which ends before the calendar does', () => {
  const offered = [
    { id: 'practice-adult-control' },
    { id: 'supervision-control' },
  ];
  assert.equal(canRecordSupervision(offered, 'supervision-control'), true);
  assert.equal(canRecordSupervision([], 'supervision-control'), false);
  assert.equal(
    canRecordSupervision(
      [{ id: 'practice-adult-control' }],
      'supervision-control',
    ),
    false,
  );
  assert.equal(canRecordSupervision(undefined, 'supervision-control'), false);
});
