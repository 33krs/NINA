import { addDays, addMonths } from '../../common/calendar-day';

/**
 * `UPCOMING`: before the period. `IN_PERIOD`: in the ideal period, or in the
 * only one the norm gives. `LATE`: in the "Tardío" period. Those three are for
 * a control with no record. `DONE`: a record says it was done, whatever the day.
 * `NOT_RECORDED`: the periods are over and there is no record: NINA only knows
 * what was recorded (docs/supervision-calendar.md).
 */
export type ControlStatus =
  'UPCOMING' | 'IN_PERIOD' | 'LATE' | 'DONE' | 'NOT_RECORDED';

/** Whether a control was done up to the last day of its ideal period, or after it. */
export type ControlTiming = 'IDEAL' | 'LATE';

export type ControlKind = 'CONTROL' | 'NUTRITION';

export interface SupervisionControl {
  code: string;
  name: string;
  kind: ControlKind;
  /** First day of the ideal period (YYYY-MM-DD). */
  periodFrom: string;
  /** Last day of the ideal period, included. */
  periodTo: string;
  /** Last day of the late period, included; null when the norm gives none. */
  lateTo: string | null;
  status: ControlStatus;
  /** The day the recorded control was done (YYYY-MM-DD); null when `DONE` does not apply. */
  performedOn: string | null;
  timing: ControlTiming | null;
}

/** A control recorded as done, as read from a health control record. */
export interface DoneControl {
  code: string;
  performedOn: string;
}

export interface SupervisionCalendar {
  applies: boolean;
  controls: SupervisionControl[];
}

export interface SupervisedPatient {
  dateOfBirth: Date;
}

/** Whole months and then days counted from the date of birth, as the norm writes them. */
type Bound = readonly [months: number, days: number];

interface ControlDefinition {
  code: string;
  name: string;
  kind: ControlKind;
  from: Bound;
  to: Bound;
  /** The late period starts the day after `to` and ends here. */
  lateTo?: Bound;
}

const control = (
  code: string,
  name: string,
  from: Bound,
  to: Bound,
  lateTo?: Bound,
): ControlDefinition => ({ code, name, kind: 'CONTROL', from, to, lateTo });

const nutrition = (
  code: string,
  name: string,
  from: Bound,
  to: Bound,
): ControlDefinition => ({ code, name, kind: 'NUTRITION', from, to });

const INFANT = 'Control de salud infantil de';

/**
 * Figura III-3 and chapter 3.2 of the Norma Técnica N° 218 (Minsal, 2021): the
 * controls and consultations that have a period, in age order. The oral health
 * controls (CERO), the breastfeeding consultations and the extra controls have
 * none and are left out.
 */
const CONTROLS: readonly ControlDefinition[] = [
  control(
    'CONTROL_DYAD',
    'Control de salud de la díada',
    [0, 0],
    [0, 9],
    [0, 28],
  ),
  control('CONTROL_1M', `${INFANT}l primer mes`, [0, 28], [1, 5], [1, 20]),
  control('CONTROL_2M', `${INFANT} los 2 meses`, [1, 21], [2, 10], [2, 20]),
  control('CONTROL_3M', `${INFANT} los 3 meses`, [2, 21], [3, 10], [3, 20]),
  control('CONTROL_4M', `${INFANT} los 4 meses`, [3, 21], [4, 10], [4, 29]),
  nutrition(
    'NUTRITION_5M',
    'Consulta nutricional de los 5 meses',
    [5, 0],
    [5, 29],
  ),
  control('CONTROL_6M', `${INFANT} los 6 meses`, [5, 21], [6, 10], [7, 20]),
  control(
    'CONTROL_8M',
    `${INFANT} los 8 meses + evaluación del DSM`,
    [7, 21],
    [8, 10],
    [11, 20],
  ),
  control(
    'CONTROL_12M',
    `${INFANT} los 12 meses`,
    [11, 21],
    [12, 29],
    [17, 20],
  ),
  control(
    'CONTROL_18M',
    `${INFANT} los 18 meses + evaluación del DSM`,
    [17, 21],
    [18, 29],
    [23, 20],
  ),
  control('CONTROL_2Y', `${INFANT} los 2 años`, [23, 21], [24, 20], [35, 20]),
  control(
    'CONTROL_3Y',
    `${INFANT} los 3 años + evaluación del DSM`,
    [35, 21],
    [36, 20],
    [47, 20],
  ),
  nutrition(
    'NUTRITION_3Y6M',
    'Consulta nutricional de los 3 años y 6 meses',
    [42, 0],
    [47, 29],
  ),
  control('CONTROL_4Y', `${INFANT} los 4 años`, [47, 21], [48, 20], [60, 29]),
  control('CONTROL_5Y', `${INFANT} los 5 años`, [60, 0], [71, 29]),
  control('CONTROL_6Y', `${INFANT} los 6 años`, [72, 0], [83, 29]),
  control('CONTROL_7Y', `${INFANT} los 7 años`, [84, 0], [95, 29]),
  control('CONTROL_8Y', `${INFANT} los 8 años`, [96, 0], [107, 29]),
  control('CONTROL_9Y', `${INFANT} los 9 años`, [108, 0], [119, 29]),
];

/** The codes and names of the controls of the calendar, in age order. */
export const CONTROL_CHOICES: readonly { code: string; name: string }[] =
  CONTROLS.map(({ code, name }) => ({ code, name }));

/** The date of birth plus the months, ending on a shorter month's last day, plus the days. */
function dayOf(dateOfBirth: Date, [months, days]: Bound): string {
  return addDays(
    new Date(`${addMonths(dateOfBirth, months)}T00:00:00.000Z`),
    days,
  );
}

/** The periods of a control, counted from the date of birth. */
function periodsOf({ from, to, lateTo }: ControlDefinition, dateOfBirth: Date) {
  return {
    periodFrom: dayOf(dateOfBirth, from),
    periodTo: dayOf(dateOfBirth, to),
    lateTo: lateTo ? dayOf(dateOfBirth, lateTo) : null,
  };
}

/**
 * The first and last day a control can be done: from the start of its ideal
 * period to the end of its late one, or of the ideal one where the norm gives
 * no late period. Null for a code that is not a control of the calendar.
 */
export function controlWindow(
  code: string,
  dateOfBirth: Date,
): { from: string; to: string } | null {
  const control = CONTROLS.find((candidate) => candidate.code === code);
  if (!control) return null;
  const { periodFrom, periodTo, lateTo } = periodsOf(control, dateOfBirth);
  return { from: periodFrom, to: lateTo ?? periodTo };
}

function statusOf(
  today: string,
  periodFrom: string,
  periodTo: string,
  lateTo: string | null,
): ControlStatus {
  if (today < periodFrom) return 'UPCOMING';
  if (today <= periodTo) return 'IN_PERIOD';
  if (lateTo !== null && today <= lateTo) return 'LATE';
  return 'NOT_RECORDED';
}

/**
 * Which health supervision controls of a child under 10 correspond to today,
 * which come next, which were done and which periods are over with no record
 * (docs/supervision-calendar.md). The periods come from the date of birth and
 * count from birth, also for a premature child; `done` is what the records say,
 * in the order they were recorded, the last record of a control winning. Past
 * the last period of the norm, 9 years 11 months 29 days, it does not apply and
 * lists nothing, whatever the records.
 */
export function supervisionCalendar(
  patient: SupervisedPatient,
  today: string,
  done: readonly DoneControl[] = [],
): SupervisionCalendar {
  const doneOn = new Map<string, string>();
  for (const { code, performedOn } of done) doneOn.set(code, performedOn);
  const controls = CONTROLS.map((definition): SupervisionControl => {
    const { code, name, kind } = definition;
    const { periodFrom, periodTo, lateTo } = periodsOf(
      definition,
      patient.dateOfBirth,
    );
    const performedOn = doneOn.get(code) ?? null;
    return {
      code,
      name,
      kind,
      periodFrom,
      periodTo,
      lateTo,
      status:
        performedOn === null
          ? statusOf(today, periodFrom, periodTo, lateTo)
          : 'DONE',
      performedOn,
      timing:
        performedOn === null
          ? null
          : performedOn <= periodTo
            ? 'IDEAL'
            : 'LATE',
    };
  });
  const lastDay = controls.reduce(
    (last, c) =>
      last > (c.lateTo ?? c.periodTo) ? last : (c.lateTo ?? c.periodTo),
    '',
  );
  if (today > lastDay) return { applies: false, controls: [] };
  return { applies: true, controls };
}
