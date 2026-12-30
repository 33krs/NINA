import { describe, expect, it } from '@jest/globals';
import { firstProblemsViolations } from '../modules/health-problems/health-problems';
import { backgroundContent, isEmptyBackground } from './patient-background';
import {
  identificationViolations,
  normalizeIdentification,
} from './patient-identification';

describe('patient background', () => {
  it('stores trimmed texts, and nothing for a blank one', () => {
    const content = backgroundContent({
      allergies: '  Penicilina ',
      habits: '   ',
      other: null,
      familyHistory: [{ condition: ' Diabetes ', relationship: 'MOTHER' }],
    });

    expect(content).toEqual({
      surgeries: null,
      allergies: 'Penicilina',
      regularMedications: null,
      habits: null,
      other: null,
      familyHistory: [{ condition: 'Diabetes', relationship: 'MOTHER' }],
    });
    expect(isEmptyBackground(content)).toBe(false);
    expect(isEmptyBackground(backgroundContent({ habits: ' ' }))).toBe(true);
  });
});

describe('the problems a patient is created with', () => {
  const check = (problems: { code: string; startedOn?: string }[]) =>
    firstProblemsViolations(problems, '2020-05-10', '2026-12-27').map(
      ({ field }) => field,
    );

  it('names each wrong one by its place', () => {
    expect(
      check([
        { code: 'I10' },
        { code: 'NOPE' },
        { code: 'E11.9', startedOn: '2020-05-09' },
        { code: 'I10' },
        { code: 'J00', startedOn: '2026-12-28' },
      ]),
    ).toEqual([
      'problems.1.code',
      'problems.2.startedOn',
      'problems.3.code',
      'problems.4.startedOn',
    ]);
  });

  it('accepts one that starts the day of the birth, and none at all', () => {
    expect(check([{ code: 'I10', startedOn: '2020-05-10' }])).toEqual([]);
    expect(check([])).toEqual([]);
  });
});

describe('the mother of a newborn without RUN', () => {
  const check = (input: Record<string, string>) =>
    identificationViolations(
      normalizeIdentification({
        identificationType: 'NEWBORN_NO_RUN' as const,
        ...input,
      }),
    ).map(({ field }) => field);

  it('is linked or written by hand, never both', () => {
    expect(check({ motherId: 'a' })).toEqual([]);
    expect(check({ motherName: 'Rosa', motherRut: '1-9' })).toEqual([]);
    expect(check({})).toEqual(['motherId']);
    expect(check({ motherId: 'a', motherName: 'Rosa' })).toEqual([
      'motherName',
    ]);
  });

  it('needs both her name and her RUT when written by hand', () => {
    expect(check({ motherName: 'Rosa' })).toEqual(['motherRut']);
    expect(check({ motherName: '  ', motherRut: '1-9' })).toEqual([
      'motherName',
    ]);
    expect(check({ motherName: 'Rosa', motherRut: '1'.repeat(21) })).toEqual([
      'motherRut',
    ]);
  });
});
