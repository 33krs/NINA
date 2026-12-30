import { URL } from 'node:url';
import { addDays, chileWallClock } from './chile-time';

/** A mistake in how the seed was called; its message is meant for the operator. */
export class SeedUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedUsageError';
  }
}

export interface SeedOptions {
  /**
   * The day of loading (YYYY-MM-DD, Chile time): ages, the history before it
   * and the agenda from it are counted from this day.
   */
  readonly anchor: string;
}

/**
 * How far back `--anchor` may go: enough for "this week's Monday", and short
 * enough that what waits to be dispensed is still in force.
 */
export const MAX_ANCHOR_AGE_DAYS = 7;

function recentDay(value: string, today: string): string {
  // A date that does not exist (2026-02-30) comes back changed from addDays.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || addDays(value, 0) !== value)
    throw new SeedUsageError('--anchor must be a date written YYYY-MM-DD');
  const oldest = addDays(today, -MAX_ANCHOR_AGE_DAYS);
  if (value < oldest || value > today)
    throw new SeedUsageError(`--anchor must be from ${oldest} to ${today}`);
  return value;
}

/** Reads `--anchor value` or `--anchor=value`; without it, today in Chile. */
export function parseSeedArgs(
  args: readonly string[],
  today: string = chileWallClock(new Date()).date,
): SeedOptions {
  let anchor = today;
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    const match = /^--anchor(?:=(.*))?$/s.exec(argument);
    if (!match) throw new SeedUsageError(`Unknown option ${argument}`);
    let value = match[1];
    if (value === undefined) {
      // A missing value must not swallow the option that follows it.
      if (index + 1 >= args.length || args[index + 1].startsWith('--'))
        throw new SeedUsageError('Option --anchor needs a value');
      value = args[++index];
    }
    anchor = recentDay(value, today);
  }
  return { anchor };
}

const LOCAL_DATABASE_ONLY =
  'The seed only runs against a database on this machine: DATABASE_URL must be a postgresql:// URL whose host is localhost, 127.x.x.x or ::1';

/** 0 to 255, written without leading zeros. */
const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';

/**
 * A loopback address in canonical dotted-quad form only: anything else (an
 * octet over 255, a leading zero) is not plainly an IP address, and a resolver
 * may ask DNS for it or read an octet as octal.
 */
const LOOPBACK_IPV4 = new RegExp(`^127(?:\\.${OCTET}){3}$`);

/**
 * Whether a DATABASE_URL is a PostgreSQL server on this machine. A `host` query
 * parameter (which can point the driver elsewhere) makes it not one.
 */
export function isLocalDatabaseUrl(url: string | undefined): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url ?? '');
  } catch {
    return false;
  }
  const host = parsed.hostname;
  return (
    (parsed.protocol === 'postgresql:' || parsed.protocol === 'postgres:') &&
    !parsed.searchParams.has('host') &&
    (host === 'localhost' || host === '[::1]' || LOOPBACK_IPV4.test(host))
  );
}

/** So the seed can never write into a shared or production database. */
export function assertLocalDatabaseUrl(url: string | undefined): void {
  if (!isLocalDatabaseUrl(url)) throw new SeedUsageError(LOCAL_DATABASE_ONLY);
}
