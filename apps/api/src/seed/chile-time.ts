/** The agenda's time zone; every seeded time is read and written in it. */
export const CHILE_TIME_ZONE = 'America/Santiago';

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const wallClockFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: CHILE_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function utcDay(date: string): number {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

/** A calendar date (YYYY-MM-DD) moved by whole days; no time zone involved. */
export function addDays(date: string, days: number): string {
  return new Date(utcDay(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The weekday of a calendar date: 0 is Sunday, 1 Monday … 6 Saturday. */
export function weekdayOf(date: string): number {
  return new Date(utcDay(date)).getUTCDay();
}

/** The Chile date and minutes after midnight that an instant shows on a clock. */
export function chileWallClock(instant: Date): {
  date: string;
  minutes: number;
} {
  const parts = Object.fromEntries(
    wallClockFormat
      .formatToParts(instant)
      .map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/**
 * The instant at which a Chile clock shows `date` and `minutes` after midnight.
 * Chile moves its clocks at midnight, so the daytime hours the seed uses always
 * exist and are never repeated; the offset is found by reading the guess back.
 */
export function chileInstant(date: string, minutes: number): Date {
  const wanted = utcDay(date) + minutes * MINUTE_MS;
  let guess = wanted;
  for (let attempt = 0; attempt < 3; attempt++) {
    const shown = chileWallClock(new Date(guess));
    const drift = utcDay(shown.date) + shown.minutes * MINUTE_MS - wanted;
    if (drift === 0) return new Date(guess);
    guess -= drift;
  }
  throw new RangeError(
    `No instant shows ${date} at minute ${minutes} in Chile`,
  );
}
