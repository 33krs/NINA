/** The clinic's time zone: a "day" in this API is a day on a Chile clock. */
const CHILE_TIME_ZONE = 'America/Santiago';

const chileDayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: CHILE_TIME_ZONE,
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The calendar day (YYYY-MM-DD) that a Chile clock shows at an instant. */
export function chileDay(instant: Date): string {
  const parts = Object.fromEntries(
    chileDayFormat
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const chileHourFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: CHILE_TIME_ZONE,
  numberingSystem: 'latn',
  hour: '2-digit',
  hourCycle: 'h23',
});

/** The hour (0 to 23) that a Chile clock shows at an instant. */
export function chileHour(instant: Date): number {
  return Number(chileHourFormat.format(instant));
}

/**
 * The first instant of a day (YYYY-MM-DD) on a Chile clock, or of the day that
 * is `plusDays` after it. Chile moves its clocks at midnight, so a day may start
 * at 01:00 and midnight cannot be assumed to exist.
 */
export function chileDayStart(day: string, plusDays = 0): Date {
  const utcMidnight = Date.parse(`${day}T00:00:00.000Z`) + plusDays * 864e5;
  // Chile is 3 or 4 hours behind UTC.
  const [summer, winter] = [3, 4].map((hours) => utcMidnight + hours * 36e5);
  const starts = chileDay(new Date(summer)) !== chileDay(new Date(summer - 1));
  return new Date(starts ? summer : winter);
}

const DAY_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Whether a value is exactly a real Gregorian day written YYYY-MM-DD: no
 * padding, no time, no impossible date such as 2026-02-30.
 */
export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== 'string' || !DAY_FORMAT.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/** A day plus whole months, ending on a shorter month's last day (YYYY-MM-DD). */
export function addMonths(day: Date, months: number): string {
  const target = day.getUTCMonth() + months;
  const lastDay = new Date(
    Date.UTC(day.getUTCFullYear(), target + 1, 0),
  ).getUTCDate();
  return new Date(
    Date.UTC(day.getUTCFullYear(), target, Math.min(day.getUTCDate(), lastDay)),
  )
    .toISOString()
    .slice(0, 10);
}

/** A day plus whole days (YYYY-MM-DD). */
export function addDays(day: Date, days: number): string {
  return new Date(day.getTime() + days * 864e5).toISOString().slice(0, 10);
}
