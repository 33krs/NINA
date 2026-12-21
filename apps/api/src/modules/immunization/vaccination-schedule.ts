/**
 * A practice subset of Chile's national immunization calendar for the first
 * years of life (docs/vaccination-schedule.md). It is NINA's own training
 * structure: it claims no conformance with the real PNI.
 *
 * Ages are counted from birth. A premature infant in stable condition is
 * vaccinated at the chronological age, so the corrected age is never used.
 *
 * The BCG is the one dose the birth weight changes: under 2000 g it is not
 * given at birth but when that weight is reached, which NINA cannot know, so it
 * is `DEFERRED` instead of due or overdue (Norma Técnica N° 218, Minsal, 2021).
 * The hepatitis B at birth has a window: after 7 days it is `LAPSED`, not
 * overdue, and the hexavalent that carries the hepatitis B goes on.
 *
 * ASSUMPTIONS, all of them in the doc with their source: the doses and ages
 * (a news article of 2026-01-13 and a Minsal press release of 2026-08-27, since
 * the official pages could not be read), the codes (NINA's own), prematurity as
 * fewer than 37 completed weeks, "overdue" one month after the due date, the
 * deferral of the BCG ending at one year of age, and the 7 days of the hepatitis
 * B at birth (the longest window of the norm, whether or not the birth was in a
 * hospital).
 */

/** Fewer than this many completed weeks of gestation is premature. */
const PREMATURE_BELOW_WEEKS = 37;
/** A dose is overdue this many months after its due date. */
const OVERDUE_AFTER_MONTHS = 1;
/** A newborn under this weight does not get the BCG at birth ("RN ≥2000 g"). */
const BCG_MIN_BIRTH_WEIGHT_GRAMS = 2000;
/** The norm gives the BCG to the unvaccinated "menores de un año": the deferral ends there. */
const BCG_DEFERRED_UNTIL_MONTHS = 12;
/** The hepatitis B at birth "hasta los 7 días post nacimiento"; after that the hexavalent goes on. */
const HEPB_BIRTH_DOSE_DAYS = 7;
/** The modeled calendar ends at 36 months; the doses that follow are school-grade ones. */
export const VACCINATION_SCHEDULE_UNTIL_MONTHS = 72;

const VACCINE_NAMES = {
  BCG: 'BCG',
  HEPB: 'Hepatitis B',
  HEXAVALENT: 'Hexavalente',
  PCV: 'Neumocócica conjugada',
  MENB: 'Meningocócica B',
  MENACWY: 'Meningocócica tetravalente',
  MMR: 'Tres Vírica',
  HEPA: 'Hepatitis A',
  VARICELLA: 'Varicela',
} as const;

type VaccineCode = keyof typeof VACCINE_NAMES;

interface CalendarDose {
  code: VaccineCode;
  ageMonths: number;
  /** Given only to a premature patient. */
  premature?: true;
}

/** In age order, and within an age in the order the sources list them. */
const CALENDAR: readonly CalendarDose[] = [
  { code: 'BCG', ageMonths: 0 },
  { code: 'HEPB', ageMonths: 0 },
  { code: 'HEXAVALENT', ageMonths: 2 },
  { code: 'PCV', ageMonths: 2 },
  { code: 'MENB', ageMonths: 2 },
  { code: 'HEXAVALENT', ageMonths: 4 },
  { code: 'PCV', ageMonths: 4 },
  { code: 'MENB', ageMonths: 4 },
  { code: 'HEXAVALENT', ageMonths: 6 },
  { code: 'PCV', ageMonths: 6, premature: true },
  { code: 'PCV', ageMonths: 12 },
  { code: 'MENACWY', ageMonths: 12 },
  { code: 'MMR', ageMonths: 12 },
  { code: 'HEXAVALENT', ageMonths: 18 },
  { code: 'MENB', ageMonths: 18 },
  { code: 'HEPA', ageMonths: 18 },
  { code: 'VARICELLA', ageMonths: 18 },
  { code: 'MMR', ageMonths: 36 },
  { code: 'VARICELLA', ageMonths: 36 },
];

/**
 * `DEFERRED`: the dose waits for a condition the calendar cannot see (the BCG of
 * a patient who weighed under 2000 g at birth, until that weight is reached).
 * `LAPSED`: the window of the dose closed and it is no longer given (the
 * hepatitis B at birth, after 7 days), which is not a gap to catch up.
 */
export type DoseStatus =
  'DONE' | 'UPCOMING' | 'DUE' | 'OVERDUE' | 'DEFERRED' | 'LAPSED';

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

export interface VaccinationSchedule {
  /** False from 6 years of age, where no doses are computed. */
  applies: boolean;
  premature: boolean;
  doses: ScheduledDose[];
}

export interface ScheduledPatient {
  dateOfBirth: Date;
  gestationalWeeksAtBirth: number | null;
  /** Null for a patient whose birth weight was never recorded. */
  birthWeightGrams: number | null;
}

export interface RegisteredVaccine {
  vaccineCode: string;
  /** YYYY-MM-DD. */
  dateAdministered: string;
}

/** The day of birth plus whole months, ending on a shorter month's last day (YYYY-MM-DD). */
function addMonths(dateOfBirth: Date, months: number): string {
  const target = dateOfBirth.getUTCMonth() + months;
  const lastDay = new Date(
    Date.UTC(dateOfBirth.getUTCFullYear(), target + 1, 0),
  ).getUTCDate();
  return new Date(
    Date.UTC(
      dateOfBirth.getUTCFullYear(),
      target,
      Math.min(dateOfBirth.getUTCDate(), lastDay),
    ),
  )
    .toISOString()
    .slice(0, 10);
}

/** The day of birth plus whole days (YYYY-MM-DD). */
function addDays(dateOfBirth: Date, days: number): string {
  return new Date(dateOfBirth.getTime() + days * 864e5)
    .toISOString()
    .slice(0, 10);
}

/** The registered days of each calendar vaccine, earliest first. */
function registeredDays(registrations: readonly RegisteredVaccine[]) {
  const days = new Map<string, string[]>();
  for (const { vaccineCode, dateAdministered } of registrations) {
    const code = vaccineCode.trim().toUpperCase();
    days.set(code, [...(days.get(code) ?? []), dateAdministered]);
  }
  for (const list of days.values()) list.sort();
  return days;
}

/**
 * The calendar of a patient: each dose with its due date and its status on
 * `today`, the day on a Chile clock (YYYY-MM-DD). The Nth earliest registration
 * of a vaccine covers the Nth dose of it; a registration of any other code, or
 * beyond the doses of the calendar, is ignored. A patient of 6 years or more
 * gets no doses. The BCG of a patient with a recorded birth weight under 2000 g
 * is `DEFERRED` until they are a year old, unless it is registered. The
 * hepatitis B at birth, unless it is registered, is `LAPSED` from the 8th day.
 */
export function vaccinationSchedule(
  patient: ScheduledPatient,
  registrations: readonly RegisteredVaccine[],
  today: string,
): VaccinationSchedule {
  const premature =
    patient.gestationalWeeksAtBirth !== null &&
    patient.gestationalWeeksAtBirth < PREMATURE_BELOW_WEEKS;
  if (
    today >= addMonths(patient.dateOfBirth, VACCINATION_SCHEDULE_UNTIL_MONTHS)
  )
    return { applies: false, premature, doses: [] };

  const bcgDeferred =
    typeof patient.birthWeightGrams === 'number' &&
    patient.birthWeightGrams < BCG_MIN_BIRTH_WEIGHT_GRAMS &&
    today < addMonths(patient.dateOfBirth, BCG_DEFERRED_UNTIL_MONTHS);
  const hepBBirthDoseLastDay = addDays(
    patient.dateOfBirth,
    HEPB_BIRTH_DOSE_DAYS,
  );
  const given = registeredDays(registrations);
  const numbered = new Map<string, number>();
  const doses = CALENDAR.filter((entry) => premature || !entry.premature).map(
    ({ code, ageMonths }): ScheduledDose => {
      const dose = (numbered.get(code) ?? 0) + 1;
      numbered.set(code, dose);
      const dueOn = addMonths(patient.dateOfBirth, ageMonths);
      const administeredOn = given.get(code)?.[dose - 1] ?? null;
      let status: DoseStatus;
      if (administeredOn !== null) status = 'DONE';
      else if (code === 'BCG' && bcgDeferred) status = 'DEFERRED';
      else if (code === 'HEPB' && dose === 1 && today > hepBBirthDoseLastDay)
        status = 'LAPSED';
      else if (today < dueOn) status = 'UPCOMING';
      else if (
        today >=
        addMonths(patient.dateOfBirth, ageMonths + OVERDUE_AFTER_MONTHS)
      )
        status = 'OVERDUE';
      else status = 'DUE';
      return {
        code,
        name: VACCINE_NAMES[code],
        dose,
        ageMonths,
        dueOn,
        status,
        administeredOn,
      };
    },
  );
  return { applies: true, premature, doses };
}
