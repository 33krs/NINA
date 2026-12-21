/**
 * A patient's gestational age at birth and the corrected age derived from it
 * (docs/patient-gestational-age.md). Premature is fewer than 37 completed weeks.
 * How long the age is corrected follows Tabla III-12 of the Norma Técnica N° 218
 * (Minsal, 2021): it depends on the gestational age and the birth weight.
 */

import { chileDay } from './agenda.ts';
import {
  birthWeightClass,
  type PatientBirthWeight,
} from './patient-birth-weight.ts';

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
/** Under 32 weeks is very low birth weight; 32 to 33+6 weeks is moderate; 34 to 36+6 late. */
const MODERATE_FROM_WEEKS = 32;
const LATE_FROM_WEEKS = 34;

/** The class of a premature patient that decides how long the age is corrected. */
export type PrematurityClass = 'VERY_LOW_BIRTH_WEIGHT' | 'MODERATE' | 'LATE';

/** Corrected months at which the correction ends, by class (Tabla III-12). */
const CORRECTED_UNTIL_MONTHS: Record<PrematurityClass, number> = {
  VERY_LOW_BIRTH_WEIGHT: 24,
  MODERATE: 12,
  LATE: 6,
};

/** Derived, never stored: fewer than 37 completed weeks. */
export function isPremature({
  gestationalWeeksAtBirth: weeks,
}: PatientGestation): boolean {
  return weeks != null && weeks < PREMATURE_BELOW_WEEKS;
}

/**
 * The class of Tabla III-12, derived and never stored; null for a patient born
 * at term or without a recorded gestational age. Very low birth weight is under
 * 32 weeks OR under 1500 g; otherwise 32 to 33+6 weeks is moderate and 34 to
 * 36+6 late. An unrecorded weight counts as none, so the weeks decide alone.
 * ASSUMPTION: exactly 1500 g is not very low ("menor de 1.500 g"; the table
 * writes "> 1500 g" for moderate, which leaves that weight in no class).
 */
export function prematurityClass(
  patient: PatientGestation & PatientBirthWeight,
): PrematurityClass | null {
  const weeks = patient.gestationalWeeksAtBirth;
  if (weeks == null || !isPremature(patient)) return null;
  if (
    weeks < MODERATE_FROM_WEEKS ||
    birthWeightClass(patient.birthWeightGrams) === 'VERY_LOW'
  )
    return 'VERY_LOW_BIRTH_WEIGHT';
  return weeks < LATE_FROM_WEEKS ? 'MODERATE' : 'LATE';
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
 * without a recorded gestational age, or whose corrected age already reached the
 * end of its class (24, 12 or 6 months, see `prematurityClass`; after that the
 * controls go by the chronological age). The age is counted from the day the
 * patient would have been born at 40 weeks, so before that day it has not
 * started. Today is the calendar day in Chile, whatever the zone of the browser;
 * the date of birth is a calendar day already. After a corrected birth on a day
 * the next month lacks (the 31st), a month ends on that month's last day, so the
 * days left over can reach 30.
 */
export function correctedAgeLabel(
  dateOfBirth: string,
  gestation: PatientGestation & PatientBirthWeight,
  today: Date,
): string | null {
  const { gestationalWeeksAtBirth: weeks, gestationalDaysAtBirth: days } =
    gestation;
  const weightClass = prematurityClass(gestation);
  if (weeks == null || days == null || weightClass === null) return null;
  const born = dayStart(new Date(dateOfBirth));
  const now = Date.parse(`${chileDay(today)}T00:00:00Z`);
  const dueDate = born + (TERM_DAYS - (weeks * 7 + days)) * 864e5;
  if (now < dueDate) return 'Aún antes de la fecha probable de parto';
  const age = monthsAndDays(dueDate, now);
  if (age.months >= CORRECTED_UNTIL_MONTHS[weightClass]) return null;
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
