import { formatDay, patientDetailPath } from './patient-record.ts';

/**
 * `UPCOMING`, `IN_PERIOD` (the ideal period, or the only one the norm gives)
 * and `LATE` (the "Tardío" period) are for a control with no record. `DONE`: a
 * record says it was done. `NOT_RECORDED`: the periods are over and there is no
 * record (docs/supervision-calendar.md).
 */
export type ControlStatus =
  'UPCOMING' | 'IN_PERIOD' | 'LATE' | 'DONE' | 'NOT_RECORDED';

/** Whether a done control was done up to the last day of its ideal period or after it. */
export type ControlTiming = 'IDEAL' | 'LATE';

/** One control of the calendar, as GET /patients/:id/supervision-calendar answers it. */
export interface SupervisionControl {
  code: string;
  name: string;
  /** A control, or a nutritional consultation. */
  kind: 'CONTROL' | 'NUTRITION';
  /** YYYY-MM-DD: the first day of the ideal period. */
  periodFrom: string;
  /** YYYY-MM-DD: the last day of the ideal period. */
  periodTo: string;
  /** YYYY-MM-DD: the last day of the late period, or null when the norm gives none. */
  lateTo: string | null;
  status: ControlStatus;
  /** YYYY-MM-DD: the day a `DONE` control was done; null otherwise. */
  performedOn: string | null;
  timing: ControlTiming | null;
}

/**
 * The health supervision calendar of a patient (docs/supervision-calendar.md):
 * the controls of the Norma Técnica N° 218 that have a period, counted from
 * birth. It does not apply past 9 years 11 months 29 days, and then has none.
 */
export interface SupervisionCalendar {
  applies: boolean;
  controls: SupervisionControl[];
}

/** How many of the next controls the sheet lists. */
const NEXT_CONTROLS_SHOWN = 3;

export const supervisionCalendarPath = (id: string) =>
  `${patientDetailPath(id)}/supervision-calendar`;

/** Where a control stands: against its periods, or the day it was done. */
export function controlStatusLabel({
  status,
  periodFrom,
  periodTo,
  lateTo,
  performedOn,
  timing,
}: Pick<
  SupervisionControl,
  'status' | 'periodFrom' | 'periodTo' | 'lateTo' | 'performedOn' | 'timing'
>): string {
  switch (status) {
    case 'UPCOMING':
      return `Del ${formatDay(periodFrom)} al ${formatDay(periodTo)}`;
    case 'IN_PERIOD':
      return lateTo
        ? `Corresponde ahora, hasta el ${formatDay(periodTo)} (tardío, hasta el ${formatDay(lateTo)})`
        : `Corresponde ahora, hasta el ${formatDay(periodTo)}`;
    case 'LATE':
      return `En período tardío, hasta el ${formatDay(lateTo ?? periodTo)}`;
    case 'NOT_RECORDED':
      return `Sin registro, período cerrado el ${formatDay(lateTo ?? periodTo)}`;
    case 'DONE':
      return `Hecho el ${formatDay(performedOn ?? '')}, ${
        timing === 'LATE' ? 'después del' : 'dentro del'
      } período ideal`;
  }
}

/** What the sheet lists up front: what corresponds now, and the next controls; the others are in their own lists. */
export function visibleControls({
  controls,
}: SupervisionCalendar): SupervisionControl[] {
  const next = new Set(
    controls
      .filter((c) => c.status === 'UPCOMING')
      .slice(0, NEXT_CONTROLS_SHOWN),
  );
  return controls.filter(
    (c) => c.status === 'IN_PERIOD' || c.status === 'LATE' || next.has(c),
  );
}

/** The controls recorded as done, in age order. */
export function doneControls({
  controls,
}: SupervisionCalendar): SupervisionControl[] {
  return controls.filter((c) => c.status === 'DONE');
}

/** The controls whose periods are over with no record, in age order: not a gap, NINA only knows what was recorded. */
export function unrecordedControls({
  controls,
}: SupervisionCalendar): SupervisionControl[] {
  return controls.filter((c) => c.status === 'NOT_RECORDED');
}

export function doneControlsLine(calendar: SupervisionCalendar): string | null {
  const done = doneControls(calendar).length;
  if (done === 0) return null;
  return done === 1 ? '1 control hecho' : `${done} controles hechos`;
}

export function unrecordedControlsLine(
  calendar: SupervisionCalendar,
): string | null {
  const unrecorded = unrecordedControls(calendar).length;
  if (unrecorded === 0) return null;
  return unrecorded === 1
    ? '1 control de una edad anterior sin registro'
    : `${unrecorded} controles de edades anteriores sin registro`;
}

/** A control can be recorded from the day its period starts, and while it has no record. */
export function canRecordControl({ status }: SupervisionControl): boolean {
  return (
    status === 'IN_PERIOD' || status === 'LATE' || status === 'NOT_RECORDED'
  );
}

/**
 * Whether the health controls the patient is offered include the one that
 * records a control. The engine offers it up to 9 full years, while the
 * calendar runs to 9 years 11 months 29 days: in the last days a control is
 * in its period but cannot be recorded, so its action is not shown.
 */
export function canRecordSupervision(
  offered: readonly { id: string }[] | undefined,
  definitionId: string,
): boolean {
  return offered?.some((definition) => definition.id === definitionId) ?? false;
}

/** The days the API accepts for a control, said where the date is asked. */
export function recordHint({
  periodFrom,
  periodTo,
  lateTo,
}: SupervisionControl): string {
  return `La fecha debe estar entre el ${formatDay(periodFrom)} y el ${formatDay(lateTo ?? periodTo)}, los períodos de este control, y no ser futura.`;
}

/** One line for the sheet: what corresponds now, what is late, and the next control. */
export function supervisionSummary({ controls }: SupervisionCalendar): string {
  const names = (status: ControlStatus) =>
    controls
      .filter((c) => c.status === status)
      .map((c) => c.name)
      .join('; ');
  const now = names('IN_PERIOD');
  const late = names('LATE');
  const next = controls.find((c) => c.status === 'UPCOMING');
  const parts: string[] = [];
  if (now) parts.push(`Corresponde ahora: ${now}`);
  if (late) parts.push(`En período tardío: ${late}`);
  if (parts.length === 0) parts.push('Ningún control pendiente ahora');
  if (next)
    parts.push(`Próximo: ${next.name}, desde el ${formatDay(next.periodFrom)}`);
  return parts.join(' · ');
}

/** The rule the calendar follows, said for a student, and what it knows about what was done. */
export function supervisionNote(): string {
  return 'Los períodos se cuentan desde el nacimiento, también en un prematuro. Un control figura como hecho cuando se registra su fecha; sin registro, la ficha no sabe si se hizo.';
}

/** What to tell the user when the calendar cannot be read. */
export function supervisionFailureMessage(): string {
  return 'No se pudo cargar el calendario de controles de salud.';
}
