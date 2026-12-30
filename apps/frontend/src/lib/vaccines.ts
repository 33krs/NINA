/**
 * Finding, assigning and registering vaccines (docs/vaccination-schedule.md,
 * "Catalogue" and "Assigned vaccines"): the catalogue comes from GET /vaccines.
 */

import { matchingOptions } from './live-search.ts';
import { formatDay, patientDetailPath } from './patient-record.ts';

/** The longest vaccine the API accepts. */
export const MAX_VACCINE = 120;

/** One vaccine of GET /vaccines; `when` says whom the calendar gives it to. */
export interface Vaccine {
  code: string;
  name: string;
  when: string;
  /** Other names it is searched by. */
  terms: string;
}

/** A pending vaccine, as GET /patients/:id/vaccine-assignments answers it. */
export interface AssignedVaccine {
  id: string;
  patientId: string;
  vaccineCode: string;
  vaccineName: string;
  /** YYYY-MM-DD, or null without a planned day. */
  plannedOn: string | null;
}

export const VACCINES_PATH = '/vaccines';

export const vaccineAssignmentsPath = (patientId: string) =>
  `${patientDetailPath(patientId)}/vaccine-assignments`;

export const vaccineAssignmentPath = (patientId: string, id: string) =>
  `${vaccineAssignmentsPath(patientId)}/${encodeURIComponent(id)}`;

/** The vaccines that hold every word typed in their code, name or other names. */
export function searchVaccines(
  catalog: readonly Vaccine[],
  text: string,
): Vaccine[] {
  const found = matchingOptions(
    catalog.map(
      ({ code, name, terms }) => [code, `${code} ${name} ${terms}`] as const,
    ),
    text,
  );
  const codes = new Set(found.map(([code]) => code));
  return catalog.filter(({ code }) => codes.has(code));
}

const plain = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * The vaccine to offer as written for what was typed, or null: it takes two
 * letters, and one the catalogue has by code or name is chosen from it.
 */
export function writtenVaccine(
  text: string,
  catalog: readonly Vaccine[],
): Vaccine | null {
  const name = text.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > MAX_VACCINE) return null;
  const sought = plain(name);
  return catalog.some(
    (entry) => plain(entry.code) === sought || plain(entry.name) === sought,
  )
    ? null
    : { code: name, name, when: '', terms: '' };
}

/** Leave it pending, or record it as given. */
export type VaccineAction = 'assign' | 'register';

export interface VaccineFormValues {
  vaccine: Vaccine | null;
  action: VaccineAction;
  /** The planned day or the day it was given, YYYY-MM-DD or empty. */
  date: string;
}

export type VaccineFormErrors = Partial<Record<'vaccine' | 'date', string>>;

export const newVaccineForm = (): VaccineFormValues => ({
  vaccine: null,
  action: 'register',
  date: '',
});

/** What is wrong with the day a vaccine was given, or nothing. */
export function doseDayError(
  date: string,
  { today, born }: { today: string; born: string },
): string | undefined {
  if (!date) return 'Indica la fecha de administración.';
  if (date > today) return 'La fecha no puede ser futura.';
  if (date < born) return 'La fecha no puede ser anterior al nacimiento.';
}

export function vaccineFormErrors(
  { vaccine, action, date }: VaccineFormValues,
  around: { today: string; born: string },
): VaccineFormErrors {
  const errors: VaccineFormErrors = {};
  if (!vaccine) errors.vaccine = 'Elige una vacuna.';
  // A planned day is optional and may be later than today.
  const wrong =
    action === 'register'
      ? doseDayError(date, around)
      : date && date < around.born
        ? 'La fecha no puede ser anterior al nacimiento.'
        : undefined;
  if (wrong) errors.date = wrong;
  return errors;
}

export const registerVaccineInput = ({ vaccine, date }: VaccineFormValues) => ({
  vaccineCode: vaccine?.code ?? '',
  dateAdministered: date,
});

export const assignVaccineInput = ({ vaccine, date }: VaccineFormValues) => ({
  vaccineCode: vaccine?.code ?? '',
  ...(date ? { plannedOn: date } : {}),
});

/** When a pending vaccine is planned. */
export const plannedLabel = (plannedOn: string | null): string =>
  plannedOn ? `Prevista el ${formatDay(plannedOn)}` : 'Sin fecha prevista';
