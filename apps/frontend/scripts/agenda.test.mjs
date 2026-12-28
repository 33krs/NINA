import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SLOT_MINUTES,
  addDays,
  appointmentIn,
  appointmentsPath,
  appointmentsStartingIn,
  cancelFailureMessage,
  chileDay,
  dayLabel,
  daySlots,
  instantAt,
  outsideSlots,
  overlaps,
  ownHours,
  patientClash,
  reserveFailureMessage,
  reserveInput,
  slotIsPast,
  slotLabel,
  weekDays,
  weekLabel,
  weekRange,
  weekStartOf,
  appointmentsOn,
  isPickableDay,
} from '../src/lib/agenda.ts';
import {
  ApiError,
  SessionUnavailableError,
  SubmissionUnconfirmedError,
} from '../src/lib/api-client.ts';

const PATIENT = '7d1c0a52-3f0e-4c1c-9d6f-0f5b1f0a9a11';
const PROFESSIONAL = '0b6d4a8e-5a7e-4f0b-8f7a-1c2d3e4f5a6b';

const apiError = (code, statusCode) =>
  new ApiError({ statusCode, code, message: code });

test('a week starts on Monday and ends on Sunday', () => {
  // 2026-12-14 is a Monday.
  assert.equal(weekStartOf('2026-12-14'), '2026-12-14');
  assert.equal(weekStartOf('2026-12-16'), '2026-12-14');
  assert.equal(weekStartOf('2026-12-20'), '2026-12-14');
  assert.equal(weekStartOf('2026-12-21'), '2026-12-21');
});

test('adding days crosses months and years without a time zone', () => {
  assert.equal(addDays('2026-12-28', 7), '2027-01-04');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
});

test('a week lists seven consecutive days from Monday', () => {
  assert.deepEqual(weekDays('2026-12-28'), [
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
    '2027-01-01',
    '2027-01-02',
    '2027-01-03',
  ]);
});

test('a wall-clock time in Chile is the right instant in summer and in winter', () => {
  assert.equal(
    instantAt('2026-12-14', 8, 0).toISOString(),
    '2026-12-14T11:00:00.000Z',
  );
  assert.equal(
    instantAt('2026-07-13', 8, 0).toISOString(),
    '2026-07-13T12:00:00.000Z',
  );
});

test('the day of an instant is the day in Chile, not in UTC', () => {
  // 23:30 on the 14th in Chile (UTC-3) is already the 15th in UTC.
  assert.equal(chileDay(new Date('2026-12-15T02:30:00Z')), '2026-12-14');
  assert.equal(chileDay(new Date('2026-12-15T03:00:00Z')), '2026-12-15');
});

test('a week range runs from Monday midnight to the next Monday midnight in Chile', () => {
  assert.deepEqual(weekRange('2026-12-14'), {
    from: '2026-12-14T03:00:00.000Z',
    to: '2026-12-21T03:00:00.000Z',
  });
});

test('a week range follows the change of hour: the week of the 31st of August is an hour shorter', () => {
  assert.deepEqual(weekRange('2026-08-31'), {
    from: '2026-08-31T04:00:00.000Z',
    to: '2026-09-07T03:00:00.000Z',
  });
});

test('a week range never passes what GET /appointments accepts', () => {
  const { from, to } = weekRange('2026-12-14');
  const span = new Date(to).getTime() - new Date(from).getTime();
  assert.ok(span > 0);
  assert.ok(span <= 31 * 24 * 60 * 60 * 1000);
});

test('a day has twenty slots of thirty minutes from 08:00 to 18:00 Chile time', () => {
  const slots = daySlots('2026-12-14');
  assert.equal(SLOT_MINUTES, 30);
  assert.equal(slots.length, 20);
  assert.equal(slots[0].start, '2026-12-14T11:00:00.000Z');
  assert.equal(slots[19].end, '2026-12-14T21:00:00.000Z');
  for (const slot of slots) {
    assert.equal(
      new Date(slot.end).getTime() - new Date(slot.start).getTime(),
      30 * 60 * 1000,
    );
  }
  for (let index = 1; index < slots.length; index++)
    assert.equal(slots[index].start, slots[index - 1].end);
});

test('a slot is labelled with its start time in Chile', () => {
  const slots = daySlots('2026-12-14');
  assert.equal(slotLabel(slots[0]), '08:00');
  assert.equal(slotLabel(slots[1]), '08:30');
  assert.equal(slotLabel(slots[19]), '17:30');
});

test('the labels of a week and of a day read in Spanish, day-month-year', () => {
  assert.equal(weekLabel('2026-12-14'), 'Semana del 14-12-2026 al 20-12-2026');
  assert.equal(dayLabel('2026-12-14'), 'lun 14-12');
  assert.equal(dayLabel('2026-12-20'), 'dom 20-12');
});

test('a slot has passed once it is over, not while it runs', () => {
  const slot = {
    start: '2026-12-21T13:00:00.000Z',
    end: '2026-12-21T13:30:00.000Z',
  };
  const at = (instant) => slotIsPast(slot, new Date(instant));

  assert.equal(at('2026-12-21T12:59:59.999Z'), false);
  assert.equal(at('2026-12-21T13:29:59.999Z'), false);
  assert.equal(at('2026-12-21T13:30:00.000Z'), true);
  assert.equal(at('2026-12-22T13:00:00.000Z'), true);
});

test('the appointment of a slot is the one that is not cancelled and has the same instants', () => {
  const [slot] = daySlots('2026-12-14');
  const open = {
    id: 'a',
    startTime: slot.start,
    endTime: slot.end,
    status: 'CONFIRMED',
  };
  assert.equal(appointmentIn([open], slot), open);
  assert.equal(appointmentIn([], slot), null);
  assert.equal(
    appointmentIn([{ ...open, startTime: '2026-12-14T11:30:00.000Z' }], slot),
    null,
  );
});

test('a cancelled appointment frees its slot', () => {
  const [slot] = daySlots('2026-12-14');
  const cancelled = {
    id: 'a',
    startTime: slot.start,
    endTime: slot.end,
    status: 'CANCELLED',
  };
  assert.equal(appointmentIn([cancelled], slot), null);
  const open = { ...cancelled, id: 'b', status: 'PENDING' };
  assert.equal(appointmentIn([cancelled, open], slot), open);
});

test('the same instant written another way still fills the slot', () => {
  const [slot] = daySlots('2026-12-14');
  const appointment = {
    id: 'a',
    startTime: '2026-12-14T08:00:00-03:00',
    endTime: '2026-12-14T11:30:00Z',
    status: 'CONFIRMED',
  };
  assert.equal(appointmentIn([appointment], slot), appointment);
});

test('the body of a reservation carries only what the API takes, confirmed', () => {
  const [slot] = daySlots('2026-12-14');
  assert.deepEqual(reserveInput(PATIENT, PROFESSIONAL, slot), {
    patientId: PATIENT,
    professionalId: PROFESSIONAL,
    startTime: slot.start,
    endTime: slot.end,
    status: 'CONFIRMED',
  });
});

test('the path of a week read names the professional and the range', () => {
  const { from, to } = weekRange('2026-12-14');
  assert.equal(
    appointmentsPath({ professionalId: PROFESSIONAL, from, to }),
    `/appointments?professionalId=${PROFESSIONAL}&from=2026-12-14T03%3A00%3A00.000Z&to=2026-12-21T03%3A00%3A00.000Z`,
  );
});

test('a taken slot says so and says the week was read again', () => {
  const message = reserveFailureMessage(
    apiError('APPOINTMENT_SLOT_TAKEN', 409),
  );
  assert.match(message, /Slot tomado/);
  assert.match(message, /actualiz/);
});

test('a slot being reserved by someone else asks to try again', () => {
  assert.match(
    reserveFailureMessage(apiError('APPOINTMENT_SLOT_BEING_RESERVED', 409)),
    /se está reservando/,
  );
});

test('a closed day is told as such', () => {
  assert.match(
    reserveFailureMessage(apiError('APPOINTMENT_DAY_BLOCKED', 409)),
    /agenda cerrada/,
  );
});

test('the other reservation failures have their own message', () => {
  assert.match(
    reserveFailureMessage(apiError('PATIENT_NOT_FOUND', 404)),
    /paciente/,
  );
  assert.match(
    reserveFailureMessage(apiError('RESERVATION_SERVICE_UNAVAILABLE', 503)),
    /no está disponible/,
  );
  assert.match(
    reserveFailureMessage(apiError('VALIDATION_FAILED', 400)),
    /Revisa/,
  );
});

test('an unconfirmed reservation tells the user to look at the week before trying again', () => {
  assert.match(
    reserveFailureMessage(new SubmissionUnconfirmedError()),
    /No se pudo confirmar/,
  );
});

test('any other reservation failure gets the general message', () => {
  const general = 'No se pudo reservar el horario. Inténtalo de nuevo.';
  assert.equal(reserveFailureMessage(new SessionUnavailableError()), general);
  assert.equal(reserveFailureMessage(new Error('x')), general);
});

test('an attended appointment says why it stays', () => {
  assert.equal(
    cancelFailureMessage(apiError('ENCOUNTER_ALREADY_RECORDED', 409)),
    'La cita ya tiene una atención registrada: no se puede cancelar.',
  );
});

test('cancel failures: a missing appointment, an unconfirmed answer and the rest', () => {
  assert.equal(
    cancelFailureMessage(apiError('APPOINTMENT_NOT_FOUND', 404)),
    'No se encontró la cita.',
  );
  assert.match(
    cancelFailureMessage(new SubmissionUnconfirmedError()),
    /No se pudo confirmar/,
  );
  assert.equal(
    cancelFailureMessage(new SessionUnavailableError()),
    'No se pudo cancelar la cita. Inténtalo de nuevo.',
  );
});

test('the agenda of everyone asks for the week and names no professional', () => {
  const { from, to } = weekRange('2026-12-14');
  assert.equal(
    appointmentsPath({ from, to }),
    '/appointments?from=2026-12-14T03%3A00%3A00.000Z&to=2026-12-21T03%3A00%3A00.000Z',
  );
});

test('a typed day is jumped to only once its year is whole', () => {
  assert.equal(isPickableDay('2027-03-05'), true);
  assert.equal(isPickableDay('1999-12-31'), true);
  for (const partial of ['', '0002-03-05', '0202-03-05', '2027-3-5'])
    assert.equal(isPickableDay(partial), false, partial);
});

test('the appointments of a day are those that start on it in Chile', () => {
  const late = { startTime: '2026-12-15T02:00:00.000Z' };
  const noon = { startTime: '2026-12-15T15:00:00.000Z' };
  assert.deepEqual(appointmentsOn([late, noon], '2026-12-14'), [late]);
  assert.deepEqual(appointmentsOn([late, noon], '2026-12-15'), [noon]);
});

const [FIRST_SLOT, SECOND_SLOT] = daySlots('2026-12-14');
const booking = (id, name, slot, extra = {}) => ({
  id,
  patientId: PATIENT,
  startTime: slot.start,
  endTime: slot.end,
  status: 'CONFIRMED',
  professional: { name },
  ...extra,
});

test('a slot of everyone holds all of its live appointments, by professional', () => {
  const rows = [
    booking('a', 'Zoe', FIRST_SLOT),
    booking('b', 'Ángela', FIRST_SLOT),
    booking('c', 'Bruno', FIRST_SLOT, { status: 'CANCELLED' }),
    booking('d', 'Bruno', SECOND_SLOT),
  ];
  assert.deepEqual(
    appointmentsStartingIn(rows, FIRST_SLOT).map(({ id }) => id),
    ['b', 'a'],
  );
});

test('a patient clashes only with a live appointment of theirs at that time', () => {
  const live = booking('a', 'Zoe', FIRST_SLOT);
  assert.equal(patientClash([live], PATIENT, FIRST_SLOT), live);
  assert.equal(patientClash([live], PATIENT, SECOND_SLOT), undefined);
  assert.equal(patientClash([live], 'other', FIRST_SLOT), undefined);
  assert.equal(patientClash([live], null, FIRST_SLOT), undefined);
  assert.equal(
    patientClash([{ ...live, status: 'CANCELLED' }], PATIENT, FIRST_SLOT),
    undefined,
  );
});

test('an appointment off the grid is kept, with its own hours', () => {
  const slots = daySlots('2026-12-14');
  const at = (from, to) => ({
    startTime: from,
    endTime: to,
    status: 'CONFIRMED',
  });
  const evening = at('2026-12-14T22:00:00.000Z', '2026-12-14T22:30:00.000Z');
  const late = at('2026-12-14T11:15:00.000Z', '2026-12-14T11:45:00.000Z');
  const exact = at(slots[0].start, slots[0].end);

  assert.deepEqual(outsideSlots([evening, late, exact], slots), [evening]);
  assert.equal(ownHours(evening), '19:00 a 19:30');
  assert.equal(ownHours(late, slots[0]), '08:15 a 08:45');
  assert.equal(ownHours(exact, slots[0]), '');
  // It takes both slots it touches, and no other.
  assert.deepEqual(
    slots.slice(0, 3).map((slot) => overlaps(late, slot)),
    [true, true, false],
  );
});
