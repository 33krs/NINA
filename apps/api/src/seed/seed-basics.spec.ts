/* global __dirname */
import { join } from 'node:path';
import { describe, expect, it, jest } from '@jest/globals';
import { chileInstant, chileWallClock, addDays, weekdayOf } from './chile-time';
import { createRandom } from './prng';
import { formatPracticeRut, rutCheckDigit } from './practice-rut';
import { seedIds, uuidV5 } from './seed-ids';
import {
  SEED_DEFAULTS,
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
  it('takes the professionals and falls back to the fixed defaults', () => {
    expect(parseSeedArgs(['--professional', 'ana'])).toEqual({
      professionals: ['ana'],
      ...SEED_DEFAULTS,
    });
  });

  it('reads every option, in both spellings, and drops repeated professionals', () => {
    expect(
      parseSeedArgs([
        '--professional=ana',
        '--professional',
        'bruno',
        '--professional',
        'ana',
        '--families',
        '3',
        '--patients=12',
        '--seed',
        '7',
        '--anchor=2026-07-06',
      ]),
    ).toEqual({
      professionals: ['ana', 'bruno'],
      families: 3,
      patients: 12,
      seed: 7,
      anchor: '2026-07-06',
    });
  });

  it.each([
    [[], 'At least one --professional <username> is required'],
    [['--professional'], 'Option --professional needs a value'],
    [
      ['--professional', '--patients=12'],
      'Option --professional needs a value',
    ],
    [
      ['--professional', 'ana', '--families', '--patients', '5'],
      'Option --families needs a value',
    ],
    [['--professional', ''], 'A professional username has 1 to 32 characters'],
    [
      ['--professional', 'x'.repeat(33)],
      'A professional username has 1 to 32 characters',
    ],
    [
      ['--professional', 'ana', '--families', '0'],
      '--families must be a whole number from 1 to 10000',
    ],
    [
      ['--professional', 'ana', '--families', '1.5'],
      '--families must be a whole number from 1 to 10000',
    ],
    [
      ['--professional', 'ana', '--patients', '50001'],
      '--patients must be a whole number from 1 to 50000',
    ],
    [
      ['--professional', 'ana', '--seed', '-1'],
      '--seed must be a whole number from 0 to 4294967295',
    ],
    [
      ['--professional', 'ana', '--anchor', '2026-12-15'],
      '--anchor must be a Monday written YYYY-MM-DD',
    ],
    [
      ['--professional', 'ana', '--anchor', '2026-02-30'],
      '--anchor must be a Monday written YYYY-MM-DD',
    ],
    [['--professional', 'ana', '--weeks', '3'], 'Unknown option --weeks'],
    [['--professional', 'ana', 'extra'], 'Unknown option extra'],
  ])('refuses %j', (args, message) => {
    expect(() => parseSeedArgs(args)).toThrow(new SeedUsageError(message));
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

describe('createRandom', () => {
  it('repeats the same sequence for the same seed and differs for another', () => {
    const first = createRandom(42);
    const second = createRandom(42);
    const other = createRandom(43);
    const a = Array.from({ length: 5 }, () => first.next());
    expect(Array.from({ length: 5 }, () => second.next())).toEqual(a);
    expect(Array.from({ length: 5 }, () => other.next())).not.toEqual(a);
    expect(a.every((value) => value >= 0 && value < 1)).toBe(true);
  });

  it('draws whole numbers inside the bounds, both included', () => {
    const random = createRandom(1);
    const values = new Set(Array.from({ length: 400 }, () => random.int(2, 4)));
    expect([...values].sort()).toEqual([2, 3, 4]);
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
  const shape = {
    version: 1,
    professionals: ['ana', 'beto'],
    families: 3,
    patients: 5,
    seed: 7,
    anchor: '2026-12-14',
  } as const;

  it('keeps the ids of the datasets already seeded', () => {
    const id = seedIds(shape);
    expect(id('patient', 0)).toBe('3c0cd014-7554-5cf2-a199-107090647135');
    expect(id('family', 2)).toBe('c3bd2b85-91fb-563d-a0ed-44d68339586a');
  });

  it('does not depend on the order the shape was written in', () => {
    const reordered = {
      anchor: shape.anchor,
      seed: shape.seed,
      patients: shape.patients,
      families: shape.families,
      professionals: shape.professionals,
      version: shape.version,
    };
    expect(seedIds(reordered)('patient', 0)).toBe(seedIds(shape)('patient', 0));
  });
});

describe('practice RUT', () => {
  it('computes the same check digit as the frontend generator', () => {
    const random = createRandom(9);
    for (let index = 0; index < 500; index++) {
      const body = String(random.int(1, 39_999_999));
      expect(rutCheckDigit(body)).toBe(frontendRut.rutCheckDigit(body));
    }
  });

  it('writes a body of the practice band the way the frontend does', () => {
    const random = createRandom(10);
    for (let index = 0; index < 200; index++) {
      const value = random.next();
      expect(formatPracticeRut(value)).toBe(
        frontendRut.generatePracticeRut(() => value),
      );
    }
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
