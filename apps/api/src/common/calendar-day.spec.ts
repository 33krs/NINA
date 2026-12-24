import { describe, expect, it } from '@jest/globals';
import {
  addDays,
  addMonths,
  chileDay,
  chileDayStart,
  isCalendarDay,
} from './calendar-day';

describe('isCalendarDay', () => {
  it.each(['2026-12-20', '2024-02-29', '2000-02-29', '1980-01-01'])(
    'accepts %s',
    (value) => {
      expect(isCalendarDay(value)).toBe(true);
    },
  );

  it.each([
    '2026-02-30',
    '2026-13-01',
    '2026-00-10',
    '2026-12-00',
    '2023-02-29',
    '2100-02-29',
    '2026-1-5',
    '26-12-20',
    '20261220',
    '2026/12/20',
    ' 2026-12-20',
    '2026-12-20 ',
    '2026-12-20\n',
    '2026-12-20T00:00:00Z',
    '2026-12-20T00:00:00.000Z',
    '٢٠٢٦-١٢-٢٠',
    '',
  ])('refuses %j', (value) => {
    expect(isCalendarDay(value)).toBe(false);
  });

  it('refuses what is not a string', () => {
    for (const value of [undefined, null, 20261220, new Date(), {}, []])
      expect(isCalendarDay(value)).toBe(false);
  });
});

describe('chileDay', () => {
  it('reads the day on a Chile clock in summer time (UTC-3)', () => {
    expect(chileDay(new Date('2026-12-20T02:59:59.999Z'))).toBe('2026-12-19');
    expect(chileDay(new Date('2026-12-20T03:00:00.000Z'))).toBe('2026-12-20');
  });

  it('reads the day on a Chile clock in winter time (UTC-4)', () => {
    expect(chileDay(new Date('2026-07-01T03:59:59.999Z'))).toBe('2026-06-30');
    expect(chileDay(new Date('2026-07-01T04:00:00.000Z'))).toBe('2026-07-01');
  });

  it('keeps the year and month across a new year', () => {
    expect(chileDay(new Date('2027-01-01T02:59:59.999Z'))).toBe('2026-12-31');
    expect(chileDay(new Date('2027-01-01T03:00:00.000Z'))).toBe('2027-01-01');
  });
});

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe('addMonths', () => {
  it.each([
    ['2026-01-15', 0, '2026-01-15'],
    ['2026-01-15', 2, '2026-03-15'],
    ['2026-01-15', 13, '2027-02-15'],
    ['2026-01-15', 72, '2032-01-15'],
  ])('adds whole months to %s: %i gives %s', (from, months, expected) => {
    expect(addMonths(day(from), months)).toBe(expected);
  });

  it.each([
    ['2026-01-31', 1, '2026-02-28'],
    ['2024-01-31', 1, '2024-02-29'],
    ['2024-02-29', 12, '2025-02-28'],
    ['2026-12-31', 2, '2027-02-28'],
    ['2026-03-31', 1, '2026-04-30'],
  ])(
    'ends on the last day of a shorter month: %s plus %i gives %s',
    (from, months, expected) => {
      expect(addMonths(day(from), months)).toBe(expected);
    },
  );
});

describe('addDays', () => {
  it.each([
    ['2026-01-15', 0, '2026-01-15'],
    ['2026-01-15', 7, '2026-01-22'],
    ['2026-01-31', 8, '2026-02-08'],
    ['2026-12-25', 10, '2027-01-04'],
  ])('adds whole days to %s: %i gives %s', (from, days, expected) => {
    expect(addDays(day(from), days)).toBe(expected);
  });

  it('counts a leap day only in a leap year', () => {
    expect(addDays(day('2024-02-25'), 7)).toBe('2024-03-03');
    expect(addDays(day('2025-02-25'), 7)).toBe('2025-03-04');
  });
});

describe('chileDayStart', () => {
  it.each([
    ['2026-01-15', '2026-01-15T03:00:00.000Z', 'summer'],
    ['2026-07-15', '2026-07-15T04:00:00.000Z', 'winter'],
    // The clock goes from 23:59 to 01:00: midnight does not exist.
    ['2026-09-06', '2026-09-06T04:00:00.000Z', 'the day summer time starts'],
    // The clock goes back at midnight, so the day before lasts 25 hours.
    ['2026-04-05', '2026-04-05T04:00:00.000Z', 'the day summer time ends'],
  ])('%s starts at %s (%s)', (day, start) => {
    const instant = chileDayStart(day);
    expect(instant.toISOString()).toBe(start);
    expect(chileDay(instant)).toBe(day);
    expect(chileDay(new Date(instant.getTime() - 1))).toBe(
      addDays(new Date(`${day}T00:00:00.000Z`), -1),
    );
  });
});
