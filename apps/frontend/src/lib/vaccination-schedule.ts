import { formatDay, patientDetailPath } from './patient-record.ts';

/**
 * `DEFERRED`: the dose waits for a condition the calendar cannot see. Today only
 * the BCG of a patient who weighed under 2000 g at birth, until that weight is
 * reached (docs/vaccination-schedule.md).
 * `LAPSED`: the window of the dose closed and it is no longer given, so it is not
 * a gap to catch up. Today only the hepatitis B at birth, after its 7 days.
 */
export type DoseStatus =
  'DONE' | 'UPCOMING' | 'DUE' | 'OVERDUE' | 'DEFERRED' | 'LAPSED';

/** One dose of the calendar, as GET /patients/:id/vaccination-schedule answers it. */
export interface ScheduledDose {
  code: string;
  name: string;
  /** The Nth dose of this vaccine in the patient's calendar. */
  dose: number;
  ageMonths: number;
  /** YYYY-MM-DD. */
  dueOn: string;
  status: DoseStatus;
  /** YYYY-MM-DD, or null while the dose is not done. */
  administeredOn: string | null;
}

/**
 * The vaccination calendar of a patient (docs/vaccination-schedule.md): a
 * practice subset of the PNI from birth to 36 months, counted from birth. It
 * does not apply from 6 years of age, and then has no doses.
 */
export interface VaccinationSchedule {
  applies: boolean;
  premature: boolean;
  doses: ScheduledDose[];
}

export const vaccinationSchedulePath = (id: string) =>
  `${patientDetailPath(id)}/vaccination-schedule`;

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** The age of a dose: "Al nacer", "2 meses", "1 año y 6 meses". */
export function doseAgeLabel(ageMonths: number): string {
  if (ageMonths === 0) return 'Al nacer';
  const years = Math.floor(ageMonths / 12);
  const months = ageMonths % 12;
  if (years === 0) return plural(months, 'mes', 'meses');
  const age = plural(years, 'año', 'años');
  return months === 0 ? age : `${age} y ${plural(months, 'mes', 'meses')}`;
}

/** The vaccine and the number of the dose: "Hexavalente, dosis 3". */
export function doseTitle({
  name,
  dose,
}: Pick<ScheduledDose, 'name' | 'dose'>): string {
  return `${name}, dosis ${dose}`;
}

/** What a status means for a dose, with the day that matters: when it was given or was due. */
export function doseStatusLabel({
  status,
  dueOn,
  administeredOn,
}: Pick<ScheduledDose, 'status' | 'dueOn' | 'administeredOn'>): string {
  switch (status) {
    case 'DONE':
      return `Aplicada el ${formatDay(administeredOn ?? dueOn)}`;
    case 'UPCOMING':
      return `Próxima: desde el ${formatDay(dueOn)}`;
    case 'DUE':
      return `Corresponde desde el ${formatDay(dueOn)}`;
    case 'OVERDUE':
      return `Vencida: correspondía el ${formatDay(dueOn)}`;
    case 'DEFERRED':
      return 'Aplazada: se aplica al alcanzar los 2000 g';
    case 'LAPSED':
      return 'Ya no corresponde: pasaron más de 7 días del nacimiento; se sigue con la hexavalente';
  }
}

/**
 * One line for the sheet: what is overdue, due and deferred, or that it is up to
 * date, and the next dose. A lapsed dose is neither pending nor a gap, so it is not counted.
 */
export function scheduleSummary({ doses }: VaccinationSchedule): string {
  const overdue = doses.filter((d) => d.status === 'OVERDUE').length;
  const due = doses.filter((d) => d.status === 'DUE').length;
  const deferred = doses.filter((d) => d.status === 'DEFERRED').length;
  const next = doses.find((d) => d.status === 'UPCOMING');
  const parts: string[] = [];
  if (overdue > 0)
    parts.push(plural(overdue, 'dosis vencida', 'dosis vencidas'));
  if (due > 0)
    parts.push(
      plural(due, 'dosis corresponde ahora', 'dosis corresponden ahora'),
    );
  if (deferred > 0)
    parts.push(
      plural(
        deferred,
        'dosis aplazada por el peso al nacer',
        'dosis aplazadas por el peso al nacer',
      ),
    );
  if (parts.length === 0) parts.push(next ? 'Al día' : 'Calendario completo');
  if (next)
    parts.push(`Próxima: ${doseTitle(next)}, el ${formatDay(next.dueOn)}`);
  return parts.join(' · ');
}

/** The rule the calendar follows, said for a student: the age counts from birth, even for a premature patient. */
export function scheduleNote({ premature }: VaccinationSchedule): string {
  return premature
    ? 'Las edades se cuentan desde el nacimiento, también en un prematuro. Por ser prematuro, el calendario incluye una dosis adicional de neumocócica a los 6 meses.'
    : 'Las edades se cuentan desde el nacimiento.';
}

/**
 * The doses the sheet keeps in view (what is overdue, due or deferred, and the
 * next date there are doses) and the rest, which it folds. Both keep the order
 * of the calendar.
 */
export function splitSchedule<
  Dose extends Pick<ScheduledDose, 'status' | 'dueOn'>,
>(doses: readonly Dose[]): { inView: Dose[]; folded: Dose[] } {
  const next = doses.find((dose) => dose.status === 'UPCOMING')?.dueOn;
  const seen = ({ status, dueOn }: Dose) =>
    status === 'OVERDUE' ||
    status === 'DUE' ||
    status === 'DEFERRED' ||
    (status === 'UPCOMING' && dueOn === next);
  return {
    inView: doses.filter(seen),
    folded: doses.filter((dose) => !seen(dose)),
  };
}

/** What to tell the user when the calendar cannot be read. */
export function scheduleFailureMessage(): string {
  return 'No se pudo cargar el calendario de vacunación.';
}
