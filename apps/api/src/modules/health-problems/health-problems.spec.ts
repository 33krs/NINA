import { describe, expect, it } from '@jest/globals';
import { DIAGNOSIS_CATALOG } from '../encounters/diagnosis-catalog';
import {
  HEALTH_PROBLEMS_PAGE_SIZE,
  addProblemViolations,
  firstProblemsViolations,
  healthProblemView,
  resolveProblemViolations,
} from './health-problems';

const TODAY = '2026-12-20';
const fields = (violations: { field: string }[]) =>
  violations.map(({ field }) => field);

describe('addProblemViolations', () => {
  it('accepts a code of the catalog with or without a start day', () => {
    expect(addProblemViolations({ code: 'I10' }, TODAY)).toEqual([]);
    expect(
      addProblemViolations({ code: 'E11.9', startedOn: '2026-03-01' }, TODAY),
    ).toEqual([]);
  });

  it('accepts today as the start day and refuses tomorrow', () => {
    expect(
      addProblemViolations({ code: 'I10', startedOn: TODAY }, TODAY),
    ).toEqual([]);
    expect(
      addProblemViolations({ code: 'I10', startedOn: '2026-12-21' }, TODAY),
    ).toEqual([
      { field: 'startedOn', message: 'startedOn must not be in the future' },
    ]);
  });

  it.each(['ZZZ', 'i10', 'I10 ', 'I1', 'J06.1', '', 'I١٠'])(
    'refuses the code %j, which is not in the catalog',
    (code) => {
      expect(addProblemViolations({ code }, TODAY)).toEqual([
        { field: 'code', message: 'code must be a diagnosis of the catalog' },
      ]);
    },
  );

  it.each([
    '2026-02-30',
    '2026-1-5',
    '20260105',
    ' 2026-01-05',
    '2026-01-05T10:00:00Z',
    '',
  ])('refuses the start day %j, which is not a calendar day', (startedOn) => {
    expect(addProblemViolations({ code: 'I10', startedOn }, TODAY)).toEqual([
      {
        field: 'startedOn',
        message: 'startedOn must be a calendar day (YYYY-MM-DD)',
      },
    ]);
  });

  it('names every wrong field at once', () => {
    expect(
      fields(
        addProblemViolations({ code: 'ZZZ', startedOn: '2027-01-01' }, TODAY),
      ),
    ).toEqual(['code', 'startedOn']);
  });
});

describe('resolveProblemViolations', () => {
  it('accepts no day, today and a past day', () => {
    expect(resolveProblemViolations({}, TODAY)).toEqual([]);
    expect(resolveProblemViolations({ resolvedOn: TODAY }, TODAY)).toEqual([]);
    expect(
      resolveProblemViolations({ resolvedOn: '2026-04-01' }, TODAY),
    ).toEqual([]);
  });

  it('refuses a future day', () => {
    expect(
      resolveProblemViolations({ resolvedOn: '2026-12-21' }, TODAY),
    ).toEqual([
      { field: 'resolvedOn', message: 'resolvedOn must not be in the future' },
    ]);
  });

  it.each(['2026-02-30', '2026-4-1', '', '2026-04-01T00:00:00Z'])(
    'refuses the day %j, which is not a calendar day',
    (resolvedOn) => {
      expect(resolveProblemViolations({ resolvedOn }, TODAY)).toEqual([
        {
          field: 'resolvedOn',
          message: 'resolvedOn must be a calendar day (YYYY-MM-DD)',
        },
      ]);
    },
  );
});

describe('healthProblemView', () => {
  it('answers days as YYYY-MM-DD and the name from the catalog', () => {
    expect(
      healthProblemView({
        id: 'p1',
        code: 'E11.9',
        status: 'RESOLVED',
        startedOn: new Date('2026-03-01T00:00:00Z'),
        resolvedOn: new Date('2026-04-02T00:00:00Z'),
      }),
    ).toEqual({
      id: 'p1',
      code: 'E11.9',
      name: expect.stringMatching(/diabetes/i),
      status: 'RESOLVED',
      startedOn: '2026-03-01',
      resolvedOn: '2026-04-02',
    });
  });

  it('answers no resolution day for an active problem', () => {
    expect(
      healthProblemView({
        id: 'p2',
        code: 'I10',
        status: 'ACTIVE',
        startedOn: new Date('2026-03-01T00:00:00Z'),
        resolvedOn: null,
      }),
    ).toMatchObject({ status: 'ACTIVE', resolvedOn: null });
  });

  it('keeps a stored code that left the catalog, without a name', () => {
    expect(
      healthProblemView({
        id: 'p3',
        code: 'Z99.9',
        status: 'ACTIVE',
        startedOn: new Date('2026-03-01T00:00:00Z'),
        resolvedOn: null,
      }),
    ).toMatchObject({ code: 'Z99.9', name: '' });
  });
});

describe('the page of the list', () => {
  it('holds every active problem: one per catalog code at most', () => {
    // An active code is unique per patient (a partial unique index), so the
    // active problems of a patient never outnumber the codes of the catalog.
    // The list shows them first; this keeps them all on its first page.
    expect(DIAGNOSIS_CATALOG.length).toBeLessThanOrEqual(
      HEALTH_PROBLEMS_PAGE_SIZE,
    );
  });
});

describe('a problem written by hand', () => {
  it('is accepted, and refused blank, too long or beside a code', () => {
    expect(addProblemViolations({ text: 'Dolor de mochila' }, TODAY)).toEqual(
      [],
    );
    expect(fields(addProblemViolations({ text: ' ' }, TODAY))).toEqual([
      'text',
    ]);
    expect(
      fields(addProblemViolations({ text: 'x'.repeat(201) }, TODAY)),
    ).toEqual(['text']);
    expect(
      fields(addProblemViolations({ code: 'I10', text: 'x' }, TODAY)),
    ).toEqual(['code']);
  });

  it('is refused twice among those a patient is created with', () => {
    expect(
      fields(
        firstProblemsViolations(
          [{ text: 'Mareo' }, { code: 'I10' }, { text: ' MAREO ' }],
          '1990-01-01',
          TODAY,
        ),
      ),
    ).toEqual(['problems.2.text']);
  });
});
