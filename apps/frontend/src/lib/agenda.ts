import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';
import { formatDay, type AppointmentStatus } from './patient-record.ts';
import type { Profession } from './professionals.ts';
import type { AppointmentRangeParams } from './query-keys.ts';

/**
 * The calendar is read and written in Chile time, like every other time of the
 * app. Chile observes daylight saving time, so a day is not always 24 hours
 * long and the zone of the browser must not decide where a day starts.
 */
export const AGENDA_TIME_ZONE = 'America/Santiago';

/** The length of a slot, and the hours of the day the grid offers. */
export const SLOT_MINUTES = 30;
const FIRST_HOUR = 8;
const LAST_HOUR = 18;

/** One row of GET /appointments. */
export interface AgendaAppointment {
  id: string;
  patientId: string;
  professionalId: string;
  /** ISO 8601 instants. */
  startTime: string;
  endTime: string;
  status: AppointmentStatus;
  professional: { id: string; name: string; profession: Profession };
  patient: { id: string; firstName: string; lastName: string };
}

/** A slot of the grid: two ISO 8601 instants, always in UTC. */
export interface Slot {
  start: string;
  end: string;
}

/** The body of POST /appointments. */
export interface ReserveAppointmentInput {
  patientId: string;
  professionalId: string;
  startTime: string;
  endTime: string;
  status: 'CONFIRMED';
}

const WALL_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: AGENDA_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  // h23, not hour12: false, which some engines write as 24:30 at midnight.
  hourCycle: 'h23',
});

function wallClock(instant: Date) {
  const parts = WALL_CLOCK.formatToParts(instant);
  const read = (type: string) =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
  };
}

/** How far the wall clock of Chile is from UTC at an instant, in milliseconds. */
function offsetAt(instant: Date): number {
  const { year, month, day, hour, minute } = wallClock(instant);
  const wall = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
  );
  return wall - Math.floor(instant.getTime() / 60_000) * 60_000;
}

const parseDay = (day: string): [number, number, number] => {
  const [year, month, date] = day.split('-').map(Number);
  return [year, month - 1, date];
};

/** The calendar day of an instant in Chile, year-month-day. */
export function chileDay(instant: Date): string {
  const { year, month, day } = wallClock(instant);
  return `${year}-${month}-${day}`;
}

/** The day `count` days after (or before, when negative) a year-month-day. */
export function addDays(day: string, count: number): string {
  const [year, month, date] = parseDay(day);
  return new Date(Date.UTC(year, month, date + count))
    .toISOString()
    .slice(0, 10);
}

/** The Monday of the week (Monday to Sunday) that holds a year-month-day. */
export function weekStartOf(day: string): string {
  const [year, month, date] = parseDay(day);
  const sinceMonday =
    (new Date(Date.UTC(year, month, date)).getUTCDay() + 6) % 7;
  return addDays(day, -sinceMonday);
}

/** The seven days of the week that starts on a Monday. */
export function weekDays(start: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

/**
 * The instant at which the wall clock of Chile reads this time on this day.
 * A minute count past 59 rolls into the next hour. A time that the change of
 * hour skips has no instant of its own and lands next to it; the grid and the
 * ends of a week never ask for one.
 */
export function instantAt(day: string, hour: number, minute: number): Date {
  const [year, month, date] = parseDay(day);
  const wall = Date.UTC(year, month, date, hour, minute);
  let instant = wall - offsetAt(new Date(wall));
  const landed = offsetAt(new Date(instant));
  if (landed !== offsetAt(new Date(wall))) instant = wall - landed;
  return new Date(instant);
}

const daysRange = (start: string, count: number) => ({
  from: instantAt(start, 0, 0).toISOString(),
  to: instantAt(addDays(start, count), 0, 0).toISOString(),
});

/** The range GET /appointments is asked for a week: Monday midnight to the next. */
export const weekRange = (start: string) => daysRange(start, 7);

/** The range GET /appointments is asked for one day. */
export const dayRange = (day: string) => daysRange(day, 1);

/** The slots of a day, earliest first. */
export function daySlots(day: string): Slot[] {
  const slots: Slot[] = [];
  for (
    let minutes = FIRST_HOUR * 60;
    minutes < LAST_HOUR * 60;
    minutes += SLOT_MINUTES
  ) {
    const end = minutes + SLOT_MINUTES;
    slots.push({
      start: instantAt(
        day,
        Math.floor(minutes / 60),
        minutes % 60,
      ).toISOString(),
      end: instantAt(day, Math.floor(end / 60), end % 60).toISOString(),
    });
  }
  return slots;
}

/**
 * The appointment that fills a slot, if any. A cancelled one does not: the
 * database lets another take its slot. Instants are compared as instants, so
 * the way the API wrote them does not matter.
 */
export function appointmentIn<
  T extends { startTime: string; endTime: string; status: string },
>(appointments: readonly T[], slot: Slot): T | null {
  const start = Date.parse(slot.start);
  const end = Date.parse(slot.end);
  return (
    appointments.find(
      (appointment) =>
        appointment.status !== 'CANCELLED' &&
        Date.parse(appointment.startTime) === start &&
        Date.parse(appointment.endTime) === end,
    ) ?? null
  );
}

/**
 * Every appointment that starts within a slot, by professional: the agenda of
 * the whole center shows several in the same one.
 */
export function appointmentsStartingIn<
  T extends {
    startTime: string;
    status: string;
    professional: { name: string };
  },
>(appointments: readonly T[], slot: Slot): T[] {
  const start = Date.parse(slot.start);
  const end = Date.parse(slot.end);
  return appointments
    .filter(({ startTime, status }) => {
      const at = Date.parse(startTime);
      return status !== 'CANCELLED' && at >= start && at < end;
    })
    .sort((a, b) =>
      a.professional.name.localeCompare(b.professional.name, 'es'),
    );
}

/** Whether an appointment that is not cancelled takes part of the slot. */
export const overlaps = (
  appointment: { startTime: string; endTime: string; status: string },
  slot: Slot,
) =>
  appointment.status !== 'CANCELLED' &&
  Date.parse(appointment.startTime) < Date.parse(slot.end) &&
  Date.parse(appointment.endTime) > Date.parse(slot.start);

/** The live appointments that start in none of these slots, earliest first. */
export const outsideSlots = <T extends { startTime: string; status: string }>(
  appointments: readonly T[],
  slots: readonly Slot[],
): T[] =>
  appointments.filter(
    ({ startTime, status }) =>
      status !== 'CANCELLED' &&
      !slots.some(
        ({ start, end }) =>
          Date.parse(startTime) >= Date.parse(start) &&
          Date.parse(startTime) < Date.parse(end),
      ),
  );

/** The hours of an appointment, or '' when they are those of the slot. */
export function ownHours(
  { startTime, endTime }: { startTime: string; endTime: string },
  slot?: Slot,
): string {
  if (
    slot &&
    Date.parse(startTime) === Date.parse(slot.start) &&
    Date.parse(endTime) === Date.parse(slot.end)
  )
    return '';
  const at = (start: string) => slotLabel({ start, end: start });
  return `${at(startTime)} a ${at(endTime)}`;
}

/** Another appointment of the patient that overlaps the slot, if any. */
export function patientClash<
  T extends {
    patientId: string;
    startTime: string;
    endTime: string;
    status: string;
  },
>(
  appointments: readonly T[],
  patientId: string | null,
  slot: Slot,
): T | undefined {
  return appointments.find(
    (appointment) =>
      appointment.patientId === patientId && overlaps(appointment, slot),
  );
}

/** Whose appointment it is, as the agenda writes a name. */
export const appointmentPatient = ({
  patient,
}: Pick<AgendaAppointment, 'patient'>) =>
  `${patient.lastName}, ${patient.firstName}`;

/**
 * The body of a reservation. The API asks for a status and has no way to
 * confirm an appointment later, so a reservation is made confirmed.
 */
export function reserveInput(
  patientId: string,
  professionalId: string,
  slot: Slot,
): ReserveAppointmentInput {
  return {
    patientId,
    professionalId,
    startTime: slot.start,
    endTime: slot.end,
    status: 'CONFIRMED',
  };
}

/** The path of GET /appointments for a range, of one professional or of all. */
export function appointmentsPath({
  professionalId,
  from,
  to,
}: AppointmentRangeParams): string {
  const query = new globalThis.URLSearchParams({
    ...(professionalId ? { professionalId } : {}),
    from,
    to,
  });
  return `/appointments?${query.toString()}`;
}

const WEEKDAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'] as const;

/** A day as its weekday and day-month, for a column heading. */
export function dayLabel(day: string): string {
  const [year, month, date] = parseDay(day);
  const weekday = WEEKDAYS[new Date(Date.UTC(year, month, date)).getUTCDay()];
  return `${weekday} ${day.slice(8, 10)}-${day.slice(5, 7)}`;
}

/** The week that starts on a Monday, as its first and last day. */
export function weekLabel(start: string): string {
  return `Semana del ${formatDay(start)} al ${formatDay(addDays(start, 6))}`;
}

const LONG_WEEKDAYS = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
] as const;

/** A day with its whole weekday and its year, for the title of the agenda. */
export function longDayLabel(day: string): string {
  const [year, month, date] = parseDay(day);
  return `${LONG_WEEKDAYS[new Date(Date.UTC(year, month, date)).getUTCDay()]} ${formatDay(day)}`;
}

/** Whether a slot is over. One that is running still takes who walks in. */
export function slotIsPast(slot: Slot, now: Date): boolean {
  return new Date(slot.end) <= now;
}

/** The start of a slot as hour:minute in Chile. */
export function slotLabel(slot: Slot): string {
  const { hour, minute } = wallClock(new Date(slot.start));
  return `${hour}:${minute}`;
}

/** What to tell the user when a reservation fails. */
export function reserveFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError) {
    if (error.code === 'APPOINTMENT_SLOT_TAKEN')
      return 'Slot tomado: otra persona reservó ese horario. Se actualizó la agenda.';
    if (error.code === 'APPOINTMENT_SLOT_BEING_RESERVED')
      return 'Ese horario se está reservando en este momento. Inténtalo de nuevo en unos segundos.';
    if (error.code === 'APPOINTMENT_DAY_BLOCKED')
      return 'Ese día tiene la agenda cerrada en el calendario institucional. Se actualizó la agenda.';
    if (error.code === 'PROFESSIONAL_NOT_FOUND')
      return 'Ese profesional ya no atiende. Elige otro.';
    if (error.code === 'PATIENT_NOT_FOUND')
      return 'No se encontró el paciente.';
    if (error.code === 'RESERVATION_SERVICE_UNAVAILABLE')
      return 'El servicio de reservas no está disponible. Inténtalo de nuevo más tarde.';
    if (error.status === 400)
      return 'Revisa los datos de la reserva e inténtalo de nuevo.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si la reserva quedó hecha. Revisa la agenda antes de intentarlo de nuevo.';
  return 'No se pudo reservar el horario. Inténtalo de nuevo.';
}

/** What to tell the user when cancelling an appointment fails. */
export function cancelFailureMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'APPOINTMENT_NOT_FOUND')
    return 'No se encontró la cita.';
  if (error instanceof ApiError && error.code === 'ENCOUNTER_ALREADY_RECORDED')
    return 'La cita ya tiene una atención registrada: no se puede cancelar.';
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si la cita quedó cancelada. Revisa la agenda antes de intentarlo de nuevo.';
  return 'No se pudo cancelar la cita. Inténtalo de nuevo.';
}
