/**
 * A patient's gestational age at birth and the corrected age derived from it
 * (docs/patient-gestational-age.md). ASSUMPTIONS, as in the API: premature is
 * fewer than 37 completed weeks, and the age is corrected until 24 months.
 */

import { chileDay } from './agenda.ts';

/** Both null for a patient created before the gestational age was recorded. */
export interface PatientGestation {
  gestationalWeeksAtBirth: number | null;
  gestationalDaysAtBirth: number | null;
}

export const GESTATIONAL_WEEKS_MIN = 22;
export const GESTATIONAL_WEEKS_MAX = 44;
export const GESTATIONAL_DAYS_MAX = 6;
const PREMATURE_BELOW_WEEKS = 37;
const TERM_DAYS = 40 * 7;
const CORRECTED_UNTIL_MONTHS = 24;

/** Derived, never stored: fewer than 37 completed weeks. */
export function isPremature({
  gestationalWeeksAtBirth: weeks,
}: PatientGestation): boolean {
  return weeks != null && weeks < PREMATURE_BELOW_WEEKS;
}

/** The gestational age as the sheet shows it, for example "32+4 semanas, prematuro". */
export function gestationLabel(gestation: PatientGestation): string {
  const { gestationalWeeksAtBirth: weeks, gestationalDaysAtBirth: days } =
    gestation;
  if (weeks == null || days == null) return 'Sin registrar';
  const age = `${weeks}+${days} semanas`;
  return isPremature(gestation) ? `${age}, prematuro` : age;
}

const dayStart = (date: Date) =>
  Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());

/** The start date plus whole months, clamped to the last day of a shorter month. */
function addMonths(start: number, months: number): number {
  const from = new Date(start);
  const target = from.getUTCMonth() + months;
  const lastDay = new Date(
    Date.UTC(from.getUTCFullYear(), target + 1, 0),
  ).getUTCDate();
  return Date.UTC(
    from.getUTCFullYear(),
    target,
    Math.min(from.getUTCDate(), lastDay),
  );
}

/** Whole calendar months from start to end (end not before start), and the days left over. */
function monthsAndDays(start: number, end: number) {
  const a = new Date(start);
  const b = new Date(end);
  let months =
    (b.getUTCFullYear() - a.getUTCFullYear()) * 12 +
    (b.getUTCMonth() - a.getUTCMonth());
  while (months > 0 && addMonths(start, months) > end) months -= 1;
  return { months, days: Math.round((end - addMonths(start, months)) / 864e5) };
}

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/**
 * The corrected age, or null when it does not apply: a patient born at term,
 * without a recorded gestational age, or already 24 months old. The age is
 * counted from the day the patient would have been born at 40 weeks, so before
 * that day it has not started. Today is the calendar day in Chile, whatever the
 * zone of the browser; the date of birth is a calendar day already. After a
 * corrected birth on a day the next month lacks (the 31st), a month ends on
 * that month's last day, so the days left over can reach 30.
 */
export function correctedAgeLabel(
  dateOfBirth: string,
  gestation: PatientGestation,
  today: Date,
): string | null {
  const { gestationalWeeksAtBirth: weeks, gestationalDaysAtBirth: days } =
    gestation;
  if (weeks == null || days == null || !isPremature(gestation)) return null;
  const born = dayStart(new Date(dateOfBirth));
  const now = Date.parse(`${chileDay(today)}T00:00:00Z`);
  if (monthsAndDays(born, now).months >= CORRECTED_UNTIL_MONTHS) return null;
  const dueDate = born + (TERM_DAYS - (weeks * 7 + days)) * 864e5;
  if (now < dueDate) return 'Aún antes de la fecha probable de parto';
  const age = monthsAndDays(dueDate, now);
  return `${plural(age.months, 'mes', 'meses')} y ${plural(age.days, 'día', 'días')}`;
}

/** What the create form sends: both numbers, or neither. */
export type GestationInput =
  | { gestationalWeeksAtBirth: number; gestationalDaysAtBirth: number }
  | Record<string, never>;

export interface GestationErrors {
  gestationalWeeksAtBirth?: string;
  gestationalDaysAtBirth?: string;
}

const INTEGER = /^\d+$/;

/**
 * The gestational age typed in the create form. Both blank means not recorded;
 * otherwise both are whole numbers in the API's ranges. Every failing field is
 * reported at once.
 */
export function validateGestation(values: {
  gestationalWeeksAtBirth?: string;
  gestationalDaysAtBirth?: string;
}):
  | { input: GestationInput; errors: Record<string, never> }
  | { errors: GestationErrors } {
  const weeksText = (values.gestationalWeeksAtBirth ?? '').trim();
  const daysText = (values.gestationalDaysAtBirth ?? '').trim();
  if (!weeksText && !daysText) return { input: {}, errors: {} };
  const errors: GestationErrors = {};
  const weeks = INTEGER.test(weeksText) ? Number(weeksText) : NaN;
  const days = INTEGER.test(daysText) ? Number(daysText) : NaN;
  if (!weeksText)
    errors.gestationalWeeksAtBirth = 'Ingresa las semanas de gestación.';
  else if (!(weeks >= GESTATIONAL_WEEKS_MIN && weeks <= GESTATIONAL_WEEKS_MAX))
    errors.gestationalWeeksAtBirth = `Las semanas son un número entero de ${GESTATIONAL_WEEKS_MIN} a ${GESTATIONAL_WEEKS_MAX}.`;
  if (!daysText)
    errors.gestationalDaysAtBirth = 'Ingresa los días de gestación.';
  else if (!(days >= 0 && days <= GESTATIONAL_DAYS_MAX))
    errors.gestationalDaysAtBirth = `Los días son un número entero de 0 a ${GESTATIONAL_DAYS_MAX}.`;
  return Object.keys(errors).length
    ? { errors }
    : {
        input: { gestationalWeeksAtBirth: weeks, gestationalDaysAtBirth: days },
        errors: {},
      };
}
