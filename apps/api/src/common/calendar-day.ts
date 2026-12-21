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
