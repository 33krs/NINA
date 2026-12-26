import { URL } from 'node:url';
import { addDays, weekdayOf } from './chile-time';

/** A mistake in how the seed was called; its message is meant for the operator. */
export class SeedUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedUsageError';
  }
}

export interface SeedOptions {
  /** Usernames of existing accounts that act as the professionals. */
  readonly professionals: readonly string[];
  readonly families: number;
  readonly patients: number;
  /** Seed of the pseudo-random generator: the same options give the same data. */
  readonly seed: number;
  /** A Monday (YYYY-MM-DD, Chile time): history before it, upcoming weeks after. */
  readonly anchor: string;
}

/** Fixed defaults, so a run that only names its professionals is deterministic. */
export const SEED_DEFAULTS = {
  families: 100,
  patients: 400,
  seed: 20261214,
  anchor: '2026-12-14',
} as const;

const LIMITS = {
  families: 10_000,
  patients: 50_000,
  seed: 4_294_967_295,
} as const;

function wholeNumber(
  name: keyof typeof LIMITS,
  value: string,
  min: number,
): number {
  const max = LIMITS[name];
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max)
    throw new SeedUsageError(
      `--${name} must be a whole number from ${min} to ${max}`,
    );
  return Number(value);
}

function monday(value: string): string {
  // A date that does not exist (2026-02-30) comes back changed from addDays.
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    addDays(value, 0) !== value ||
    weekdayOf(value) !== 1
  )
    throw new SeedUsageError('--anchor must be a Monday written YYYY-MM-DD');
  return value;
}

/** Reads `--name value` or `--name=value`; `--professional` may repeat. */
export function parseSeedArgs(args: readonly string[]): SeedOptions {
  const professionals: string[] = [];
  const values: Partial<
    Record<'families' | 'patients' | 'seed' | 'anchor', string>
  > = {};
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    const match =
      /^--(professional|families|patients|seed|anchor)(?:=(.*))?$/s.exec(
        argument,
      );
    if (!match) throw new SeedUsageError(`Unknown option ${argument}`);
    const [, name, inline] = match;
    let value = inline;
    if (value === undefined) {
      // A missing value must not swallow the option that follows it.
      if (index + 1 >= args.length || args[index + 1].startsWith('--'))
        throw new SeedUsageError(`Option --${name} needs a value`);
      value = args[++index];
    }
    if (name === 'professional') {
      if (value.length < 1 || value.length > 32)
        throw new SeedUsageError(
          'A professional username has 1 to 32 characters',
        );
      if (!professionals.includes(value)) professionals.push(value);
    } else values[name as keyof typeof values] = value;
  }
  if (professionals.length === 0)
    throw new SeedUsageError(
      'At least one --professional <username> is required',
    );
  return {
    professionals,
    families:
      values.families === undefined
        ? SEED_DEFAULTS.families
        : wholeNumber('families', values.families, 1),
    patients:
      values.patients === undefined
        ? SEED_DEFAULTS.patients
        : wholeNumber('patients', values.patients, 1),
    seed:
      values.seed === undefined
        ? SEED_DEFAULTS.seed
        : wholeNumber('seed', values.seed, 0),
    anchor:
      values.anchor === undefined
        ? SEED_DEFAULTS.anchor
        : monday(values.anchor),
  };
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
