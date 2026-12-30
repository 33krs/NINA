/* global __dirname */
import { join } from 'node:path';
import { describe, expect, it, jest } from '@jest/globals';
import { chileInstant, chileWallClock, addDays, weekdayOf } from './chile-time';
import { practiceRut, rutCheckDigit } from './practice-rut';
import { seedIds, uuidV5 } from './seed-ids';
import {
  SeedUsageError,
  assertLocalDatabaseUrl,
  parseSeedArgs,
} from './seed-options';

// The patient form's generator, loaded at run time: a static import would pull
// a frontend file into the API build and move its output under dist/api/src.
interface FrontendPracticeRut {
  rutCheckDigit(body: string): string;
  generatePracticeRut(random: () => number): string;
}
const frontendRut = jest.requireActual<FrontendPracticeRut>(
  join(__dirname, '../../../frontend/src/lib/practice-rut.ts'),
);

describe('parseSeedArgs', () => {
  const TODAY = '2026-12-30';

  it('loads as of today without options', () => {
    expect(parseSeedArgs([], TODAY)).toEqual({ anchor: TODAY });
  });

  it('takes a recent day, in both spellings', () => {
    for (const args of [['--anchor', '2026-12-28'], ['--anchor=2026-12-28']])
      expect(parseSeedArgs(args, TODAY)).toEqual({ anchor: '2026-12-28' });
    expect(parseSeedArgs(['--anchor', '2026-12-23'], TODAY)).toEqual({
      anchor: '2026-12-23',
    });
  });

  it.each([
    // The seed brings its own professionals and its own twenty patients.
    [['--professional', 'ana'], 'Unknown option --professional'],
    [['--patients', '400'], 'Unknown option --patients'],
    [['--families', '100'], 'Unknown option --families'],
    [['--seed', '1'], 'Unknown option --seed'],
    [['extra'], 'Unknown option extra'],
    [['--anchor'], 'Option --anchor needs a value'],
    [['--anchor', '--anchor'], 'Option --anchor needs a value'],
    [['--anchor', '2026-02-30'], '--anchor must be a date written YYYY-MM-DD'],
    [['--anchor', 'monday'], '--anchor must be a date written YYYY-MM-DD'],
    [
      ['--anchor', '2026-12-31'],
      '--anchor must be from 2026-12-23 to 2026-12-30',
    ],
    [
      ['--anchor', '2026-12-22'],
      '--anchor must be from 2026-12-23 to 2026-12-30',
    ],
  ])('refuses %j', (args, message) => {
    expect(() => parseSeedArgs(args, TODAY)).toThrow(
      new SeedUsageError(message),
    );
  });
});

describe('assertLocalDatabaseUrl', () => {
  it.each([
    'postgresql://nina:secret@localhost:5432/nina_db?schema=public',
    'postgres://nina@127.0.0.1:55432/nina',
    'postgresql://nina@127.1.2.3/nina',
    'postgresql://nina@127.255.255.255/nina',
    'postgresql://nina@[::1]:5432/nina',
  ])('accepts %s', (url) => {
    expect(() => assertLocalDatabaseUrl(url)).not.toThrow();
  });

  it.each([
    undefined,
    '',
    'not a url',
    'mysql://nina@localhost/nina',
    'postgresql://nina@db.example.com:5432/nina',
    'postgresql://nina@10.0.0.5/nina',
    'postgresql://nina@localhost.example.com/nina',
    // Not canonical IPv4: a resolver may ask DNS for them or read 010 as octal.
    'postgresql://nina@127.999.999.999/nina',
    'postgresql://nina@127.0.0.256/nina',
    'postgresql://nina@127.0.0.010/nina',
    'postgresql://nina@localhost/nina?host=/var/run/postgresql',
    'postgresql://nina@localhost/nina?host=db.example.com',
  ])('refuses %s', (url) => {
    expect(() => assertLocalDatabaseUrl(url)).toThrow(
      new SeedUsageError(
        'The seed only runs against a database on this machine: DATABASE_URL must be a postgresql:// URL whose host is localhost, 127.x.x.x or ::1',
      ),
    );
  });
});

describe('uuidV5', () => {
  it('matches the reference values of RFC 4122 name-based UUIDs', () => {
    expect(
      uuidV5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'www.example.com'),
    ).toBe('2ed6657d-e927-568b-95e1-2665a8aea6a2');
    expect(uuidV5('6ba7b810-9dad-11d1-80b4-00c04fd430c8', 'python.org')).toBe(
      '886313e1-3b8a-5372-9b90-0c9aee199e5d',
    );
  });
});

describe('seedIds', () => {
  const shape = { version: 2, anchor: '2026-12-30' } as const;

  it('gives the same ids to the same shape, and others to another day', () => {
    expect(seedIds(shape)('patient', 'ana')).toBe(
      seedIds({ anchor: shape.anchor, version: shape.version })(
        'patient',
        'ana',
      ),
    );
    expect(
      seedIds({ ...shape, anchor: '2026-12-31' })('patient', 'ana'),
    ).not.toBe(seedIds(shape)('patient', 'ana'));
  });
});

describe('practice RUT', () => {
  it('computes the same check digit as the frontend generator', () => {
    for (let index = 0; index < 500; index++) {
      const body = String(1 + index * 79_999);
      expect(rutCheckDigit(body)).toBe(frontendRut.rutCheckDigit(body));
    }
  });

  it('writes a body of the practice band the way the frontend does', () => {
    for (let index = 0; index < 200; index++) {
      const written = frontendRut.generatePracticeRut(() => index / 200);
      const body = Number(written.slice(0, -2).replaceAll('.', ''));
      expect(practiceRut(body)).toBe(written);
    }
  });

  it('refuses a body outside the practice band', () => {
    for (const body of [29_999_999, 40_000_000, 30_000_000.5])
      expect(() => practiceRut(body)).toThrow(RangeError);
  });
});

describe('Chile time', () => {
  it('turns a wall-clock time in Chile into its instant, in summer and in winter', () => {
    expect(chileInstant('2026-12-14', 8 * 60).toISOString()).toBe(
      '2026-12-14T11:00:00.000Z',
    );
    expect(chileInstant('2026-07-06', 8 * 60 + 30).toISOString()).toBe(
      '2026-07-06T12:30:00.000Z',
    );
  });

  it('reads an instant back as its Chile date and minutes', () => {
    expect(chileWallClock(new Date('2026-12-14T11:00:00.000Z'))).toEqual({
      date: '2026-12-14',
      minutes: 480,
    });
  });

  it('adds days to a calendar date and names its weekday (0 is Sunday)', () => {
    expect(addDays('2026-12-14', 7)).toBe('2026-12-21');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(weekdayOf('2026-12-14')).toBe(1);
    expect(weekdayOf('2026-12-20')).toBe(0);
  });
});
