import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';
import {
  BLOCK_TYPES,
  agendaBlocks,
  agendaClosedText,
  blockFailureMessage,
  blockInput,
  blockText,
  calendarPath,
  closedNotice,
  dayText,
  monthLabel,
  monthOf,
  monthWeeks,
  otherMonth,
  unblockFailureMessage,
  unblockPath,
  weekCalendarPath,
} from '../src/lib/institutional-calendar.ts';

const error = (statusCode, code) =>
  new ApiError({ statusCode, code, message: 'x' });
const block = {
  id: 'b1',
  day: '2027-01-01',
  type: 'PHARMACY',
  reason: 'Feriado',
  blockedAt: '2026-12-26T12:00:00.000Z',
  blockedBy: { id: 'u1', username: 'admin' },
};

test('a month is moved across years and named in Spanish', () => {
  assert.equal(monthOf('2026-12-26'), '2026-12');
  assert.equal(otherMonth('2026-12', 1), '2027-01');
  assert.equal(otherMonth('2027-01', -1), '2026-12');
  assert.equal(monthLabel('2027-08'), 'Agosto de 2027');
});

test('the weeks of a month start on Monday and hold each day once', () => {
  const weeks = monthWeeks('2028-02');
  assert.ok(weeks.every((week) => week.length === 7));
  // 2028-02-01 is a Tuesday, and that February has 29 days.
  assert.deepEqual(weeks[0].slice(0, 2), [null, '2028-02-01']);
  const days = weeks.flat().filter(Boolean);
  assert.equal(days.length, 29);
  assert.equal(days.at(-1), '2028-02-29');
  // One that starts on Monday has no empty first week.
  assert.equal(monthWeeks('2027-02')[0][0], '2027-02-01');
  assert.equal(monthWeeks('2027-02').length, 4);
});

test('the calendar is read for the month on screen and the following one', () => {
  assert.equal(
    calendarPath('2026-12'),
    '/institutional-calendar?from=2026-12-01&to=2027-01-31',
  );
  assert.equal(
    unblockPath('a/b'),
    '/institutional-calendar/blocks/a%2Fb/removal',
  );
});

test('a block needs a type and a reason', () => {
  const draft = { type: '', reason: ' Feriado ' };
  assert.equal(
    blockInput('2027-01-01', draft).error,
    'Elige el tipo de bloqueo.',
  );
  assert.equal(
    blockInput('2027-01-01', { type: 'GENERAL', reason: '  ' }).error,
    'Escribe el motivo del bloqueo.',
  );
  assert.deepEqual(blockInput('2027-01-01', { ...draft, type: 'GENERAL' }), {
    ok: true,
    input: { day: '2027-01-01', type: 'GENERAL', reason: 'Feriado' },
  });
});

test('a blocked day says its type, reason and responsible', () => {
  assert.deepEqual(
    BLOCK_TYPES.map(({ label }) => label),
    ['Bloqueo general', 'Bloqueo farmacia', 'Bloqueo agenda'],
  );
  assert.equal(
    blockText(block),
    'Bloqueo farmacia · Motivo: Feriado · Responsable: admin',
  );
  assert.equal(
    dayText('2027-01-01', block, 2),
    '01-01-2027 · Bloqueo farmacia · Motivo: Feriado · Responsable: admin · 2 próximos despachos',
  );
  assert.equal(dayText('2027-01-02', undefined, 0), '02-01-2027');
  assert.equal(
    dayText('2027-01-02', undefined, 1),
    '02-01-2027 · 1 próximo despacho',
  );
});

test('a day with appointments says how many it has', () => {
  assert.equal(
    dayText('2027-01-02', undefined, 0, 1),
    '02-01-2027 · Con Agendas: 1 hora dada',
  );
  assert.equal(
    dayText('2027-01-02', undefined, 1, 3),
    '02-01-2027 · 1 próximo despacho · Con Agendas: 3 horas dadas',
  );
});

test('a general or agenda block shuts the agenda, a pharmacy one does not', () => {
  const on = (day, type) => ({ ...block, day, type });
  const shut = agendaBlocks([
    on('2027-01-01', 'GENERAL'),
    on('2027-01-02', 'PHARMACY'),
    on('2027-01-03', 'AGENDA'),
  ]);
  assert.deepEqual([...shut.keys()], ['2027-01-01', '2027-01-03']);
  assert.equal(
    agendaClosedText(shut.get('2027-01-01')),
    'Agenda cerrada: Feriado',
  );
});

test('the agenda reads the calendar of the week on screen', () => {
  assert.equal(
    weekCalendarPath('2026-12-28'),
    '/institutional-calendar?from=2026-12-28&to=2027-01-03',
  );
});

test('a next date on a closed day is warned of', () => {
  const closed = [{ day: '2027-01-01', reason: 'Feriado' }];
  assert.equal(
    closedNotice(closed, '2027-01-01'),
    'Farmacia no atiende el 01-01-2027: Feriado.',
  );
  assert.equal(closedNotice(closed, '2027-01-02'), '');
  assert.equal(closedNotice(closed, null), '');
});

test('each failure says what to do', () => {
  assert.match(
    blockFailureMessage(error(409, 'CALENDAR_DAY_BLOCKED')),
    /ya está bloqueado/,
  );
  assert.match(blockFailureMessage(error(400, 'VALIDATION_FAILED')), /futuro/);
  assert.match(
    unblockFailureMessage(error(404, 'CALENDAR_BLOCK_NOT_FOUND')),
    /ya se había desbloqueado/,
  );
  assert.match(
    unblockFailureMessage(error(409, 'CALENDAR_DAY_PAST')),
    /ya pasó/,
  );
  for (const message of [blockFailureMessage, unblockFailureMessage]) {
    assert.match(message(new SubmissionUnconfirmedError()), /Revisa/);
    assert.match(message(new Error('x')), /Inténtalo de nuevo/);
  }
});
