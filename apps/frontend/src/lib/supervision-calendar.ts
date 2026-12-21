import { formatDay, patientDetailPath } from './patient-record.ts';

/**
 * `IN_PERIOD`: in the ideal period, or in the only one the norm gives. `LATE`:
 * in the "Tardío" period. `CLOSED`: the periods are over, and NINA does not
 * record yet whether the control was done (docs/supervision-calendar.md).
 */
export type ControlStatus = 'UPCOMING' | 'IN_PERIOD' | 'LATE' | 'CLOSED';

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

/** Where today is against the periods of a control, with the days that matter. */
export function controlStatusLabel({
  status,
  periodFrom,
  periodTo,
  lateTo,
}: Pick<
  SupervisionControl,
  'status' | 'periodFrom' | 'periodTo' | 'lateTo'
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
    case 'CLOSED':
      return `Período cerrado el ${formatDay(lateTo ?? periodTo)}`;
  }
}

/** What the sheet lists: what corresponds now, and the next controls; never the closed ones. */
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

/** The closed periods are counted, not listed, and are not a gap: NINA does not know if they were done. */
export function closedControlsLine({
  controls,
}: SupervisionCalendar): string | null {
  const closed = controls.filter((c) => c.status === 'CLOSED').length;
  if (closed === 0) return null;
  return closed === 1
    ? '1 control de una edad anterior: aún no se registra si se hizo'
    : `${closed} controles de edades anteriores: aún no se registra si se hicieron`;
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
  if (parts.length === 0) parts.push('Ningún control corresponde ahora');
  if (next)
    parts.push(`Próximo: ${next.name}, desde el ${formatDay(next.periodFrom)}`);
  return parts.join(' · ');
}

/** The rule the calendar follows, said for a student, and what it does not know yet. */
export function supervisionNote(): string {
  return 'Los períodos se cuentan desde el nacimiento, también en un prematuro. La ficha todavía no registra qué controles se hicieron: solo muestra cuáles corresponden por edad.';
}

/** What to tell the user when the calendar cannot be read. */
export function supervisionFailureMessage(): string {
  return 'No se pudo cargar el calendario de controles de salud.';
}
