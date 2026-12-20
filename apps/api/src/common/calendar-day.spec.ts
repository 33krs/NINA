import { describe, expect, it } from '@jest/globals';
import { chileDay, isCalendarDay } from './calendar-day';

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
