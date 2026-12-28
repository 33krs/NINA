import { describe, expect, it } from '@jest/globals';
import { diagnosisViolations } from './encounter-diagnoses';

const written = (text: string) => [{ text, isPrincipal: true }];

describe('a written diagnosis that is now the name of a code', () => {
  it('is refused when new, and kept when the encounter already has it', () => {
    expect(diagnosisViolations(written('Fibromialgia'))).toHaveLength(1);
    expect(
      diagnosisViolations(written('Fibromialgia'), ['Fibromialgia']),
    ).toEqual([]);
    expect(
      diagnosisViolations(written('  Fibromialgia '), ['Fibromialgia']),
    ).toEqual([]);
    expect(
      diagnosisViolations(written('fibromialgia'), ['Fibromialgia']),
    ).toHaveLength(1);
  });
});
