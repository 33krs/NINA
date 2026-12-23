import { describe, expect, it } from '@jest/globals';
import { SUPERVISION_CONTROL } from '../health-controls/definitions/supervision-control';
import { controlWindow, supervisionCalendar } from './supervision-calendar';

/**
 * An independent reading of the norm table of docs/supervision-calendar.md
 * (not of the code under test) with its own calendar arithmetic, so the days
 * a control accepts are checked against it for every month end and leap day.
 * Each period is [months, days] from the date of birth.
 */
type Offset = [number, number];
const NORM: Record<string, { from: Offset; to: Offset; late?: Offset }> = {
  CONTROL_DYAD: { from: [0, 0], to: [0, 9], late: [0, 28] },
  CONTROL_1M: { from: [0, 28], to: [1, 5], late: [1, 20] },
  CONTROL_2M: { from: [1, 21], to: [2, 10], late: [2, 20] },
  CONTROL_3M: { from: [2, 21], to: [3, 10], late: [3, 20] },
  CONTROL_4M: { from: [3, 21], to: [4, 10], late: [4, 29] },
  NUTRITION_5M: { from: [5, 0], to: [5, 29] },
  CONTROL_6M: { from: [5, 21], to: [6, 10], late: [7, 20] },
  CONTROL_8M: { from: [7, 21], to: [8, 10], late: [11, 20] },
  CONTROL_12M: { from: [11, 21], to: [12, 29], late: [17, 20] },
  CONTROL_18M: { from: [17, 21], to: [18, 29], late: [23, 20] },
  CONTROL_2Y: { from: [23, 21], to: [24, 20], late: [35, 20] },
  CONTROL_3Y: { from: [35, 21], to: [36, 20], late: [47, 20] },
  NUTRITION_3Y6M: { from: [42, 0], to: [47, 29] },
  CONTROL_4Y: { from: [47, 21], to: [48, 20], late: [60, 29] },
  CONTROL_5Y: { from: [60, 0], to: [71, 29] },
  CONTROL_6Y: { from: [72, 0], to: [83, 29] },
  CONTROL_7Y: { from: [84, 0], to: [95, 29] },
  CONTROL_8Y: { from: [96, 0], to: [107, 29] },
  CONTROL_9Y: { from: [108, 0], to: [119, 29] },
};

const isLeap = (year: number) =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const daysIn = (year: number, month: number) =>
  [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month];
const pad = (value: number) => String(value).padStart(2, '0');

/** Days since 1970-01-01 by civil arithmetic, with no Date involved. */
function ordinal(year: number, month: number, day: number) {
  let total = 0;
  for (let y = 1970; y < year; y++) total += isLeap(y) ? 366 : 365;
  for (let m = 0; m < month; m++) total += daysIn(year, m);
  return total + day - 1;
}
function fromOrdinal(ordinalDay: number) {
  let rest = ordinalDay;
  let year = 1970;
  while (rest >= (isLeap(year) ? 366 : 365)) rest -= isLeap(year++) ? 366 : 365;
  let month = 0;
  while (rest >= daysIn(year, month)) rest -= daysIn(year, month++);
  return `${year}-${pad(month + 1)}-${pad(rest + 1)}`;
}
const parts = (day: string) => day.split('-').map(Number);
const shift = (day: string, days: number) => {
  const [year, month, date] = parts(day);
  return fromOrdinal(ordinal(year, month - 1, date) + days);
};
/** The months from birth first (a day past the end of a month falls on its last), then the days. */
function after(dateOfBirth: string, [months, days]: Offset) {
  const [year, month, date] = parts(dateOfBirth);
  const total = month - 1 + months;
  const targetYear = year + Math.floor(total / 12);
  const targetMonth = total % 12;
  const targetDate = Math.min(date, daysIn(targetYear, targetMonth));
  return fromOrdinal(ordinal(targetYear, targetMonth, targetDate) + days);
}

const BIRTHS: string[] = [];
for (let day = ordinal(2015, 11, 1); day <= ordinal(2018, 2, 31); day++)
  BIRTHS.push(fromOrdinal(day));
BIRTHS.push('2000-02-29', '2012-02-29', '2016-02-29', '2020-02-29');

const born = (day: string) => new Date(`${day}T00:00:00.000Z`);
const windowOf = (dateOfBirth: string, code: string) => ({
  from: after(dateOfBirth, NORM[code].from),
  to: after(dateOfBirth, NORM[code].late ?? NORM[code].to),
});

describe('the supervision control against the norm table, for every month end and leap day', () => {
  it('accepts from the first day of the ideal period to the last day of the late one', () => {
    const wrong: string[] = [];
    for (const dateOfBirth of BIRTHS)
      for (const code of Object.keys(NORM)) {
        const got = controlWindow(code, born(dateOfBirth));
        const want = windowOf(dateOfBirth, code);
        if (got?.from !== want.from || got.to !== want.to)
          wrong.push(`${dateOfBirth} ${code}: ${JSON.stringify(got)}`);
      }

    expect(wrong).toEqual([]);
    expect(controlWindow('CONTROL_10Y', born('2020-01-01'))).toBeNull();
  });

  it('refuses the day before the window, the day after it and a day in the future, and accepts both ends and today', () => {
    const wrong: string[] = [];
    const violations = (
      dateOfBirth: string,
      control: string,
      performedOn: string,
      today: string,
    ) =>
      SUPERVISION_CONTROL.check?.(
        { control, performedOn },
        { dateOfBirth: born(dateOfBirth), today },
      ) ?? [];
    for (const dateOfBirth of BIRTHS)
      for (const code of Object.keys(NORM)) {
        const { from, to } = windowOf(dateOfBirth, code);
        const later = shift(to, 5);
        const cases: [string, string, string, number][] = [
          ['first day', from, later, 0],
          ['last day', to, later, 0],
          ['today, the first day', from, from, 0],
          ['the day before', shift(from, -1), later, 1],
          ['the day after', shift(to, 1), later, 1],
          ['tomorrow', shift(from, 1), from, 1],
        ];
        for (const [name, performedOn, today, count] of cases) {
          const found = violations(dateOfBirth, code, performedOn, today);
          const fields = found.map((violation) => violation.field);
          if (
            found.length !== count ||
            fields.some((field) => field !== 'answers.performedOn')
          )
            wrong.push(`${dateOfBirth} ${code} ${name}: ${found.length}`);
        }
      }

    expect(wrong).toEqual([]);
  });

  it('says on time up to the last day of the ideal period and late from the next one', () => {
    const wrong: string[] = [];
    const timing = (dateOfBirth: string, code: string, performedOn: string) =>
      supervisionCalendar(
        { dateOfBirth: born(dateOfBirth) },
        shift(dateOfBirth, 9 * 365 + 200),
        [{ code, performedOn }],
      ).controls.find((control) => control.code === code);
    for (const dateOfBirth of BIRTHS.filter((_, index) => index % 7 === 0))
      for (const [code, period] of Object.entries(NORM)) {
        const ideal = after(dateOfBirth, period.to);
        const onTime = timing(dateOfBirth, code, ideal);
        if (onTime?.status !== 'DONE' || onTime.timing !== 'IDEAL')
          wrong.push(`${dateOfBirth} ${code} on the last ideal day`);
        if (period.late === undefined) continue;
        const late = timing(dateOfBirth, code, shift(ideal, 1));
        if (late?.status !== 'DONE' || late.timing !== 'LATE')
          wrong.push(`${dateOfBirth} ${code} the day after`);
      }

    expect(wrong).toEqual([]);
  });
});
