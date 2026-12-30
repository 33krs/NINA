import { describe, expect, it } from '@jest/globals';
import { DIAGNOSIS_CATALOG } from '../encounters/diagnosis-catalog';
import { CHRONIC_CATEGORIES, patientRisk, riskLevel } from './patient-risk';

const codes = (...list: string[]) => list.map((code) => ({ code }));

describe('riskLevel', () => {
  it('is G0 with no chronic condition and goes up one level per condition up to G3', () => {
    expect([0, 1, 2, 3].map(riskLevel)).toEqual(['G0', 'G1', 'G2', 'G3']);
  });

  it('stays at G3 from three conditions on', () => {
    expect([4, 5, 10].map(riskLevel)).toEqual(['G3', 'G3', 'G3']);
  });
});

describe('CHRONIC_CATEGORIES', () => {
  it('is the chronic set the docs state, each of them in the catalog', () => {
    expect([...CHRONIC_CATEGORIES].sort()).toEqual([
      'E03',
      'E11',
      'E66',
      'E78',
      'F32',
      'I10',
      'I25',
      'I50',
      'J44',
      'J45',
    ]);
    for (const category of CHRONIC_CATEGORIES)
      expect(
        DIAGNOSIS_CATALOG.some(({ code }) => code.startsWith(category)),
      ).toBe(true);
  });

  it('counts a variant of a condition, and two of one condition only once', () => {
    expect(patientRisk(codes('E11.2')).level).toBe('G1');
    expect(patientRisk(codes('E11.9', 'E11.2', 'I25.1'))).toMatchObject({
      level: 'G2',
      conditions: [{ code: 'E11.2' }, { code: 'I25.1' }],
    });
    expect(patientRisk(codes('E78.6', 'E78.9', 'E10.9')).level).toBe('G0');
  });
});

describe('patientRisk', () => {
  it('is G0 with no conditions for a patient with no active problems', () => {
    expect(patientRisk([])).toEqual({ level: 'G0', conditions: [] });
  });

  it('counts a chronic problem and answers it with its name', () => {
    expect(patientRisk(codes('I10'))).toEqual({
      level: 'G1',
      conditions: [{ code: 'I10', name: 'Hipertensión esencial (primaria)' }],
    });
  });

  it('does not count acute, symptom or preventive codes', () => {
    // J06.9 acute infection, R51 headache, Z00.0 general exam, K30 dyspepsia.
    expect(patientRisk(codes('J06.9', 'R51', 'Z00.0', 'K30'))).toEqual({
      level: 'G0',
      conditions: [],
    });
  });

  it('counts only the chronic ones among a mix, ordered by code', () => {
    const result = patientRisk(codes('J45.9', 'R51', 'E11.9', 'I10'));

    expect(result.level).toBe('G3');
    expect(result.conditions.map(({ code }) => code)).toEqual([
      'E11.9',
      'I10',
      'J45.9',
    ]);
  });

  it('reaches G2 with two and G3 with three or more', () => {
    expect(patientRisk(codes('I10', 'E11.9')).level).toBe('G2');
    expect(
      patientRisk(codes('I10', 'E11.9', 'E78.5', 'E66.9', 'I50.9')).level,
    ).toBe('G3');
  });

  it('counts a code once even if it were listed twice', () => {
    expect(patientRisk(codes('I10', 'I10')).level).toBe('G1');
  });

  it('ignores a code that is not in the catalog', () => {
    expect(patientRisk(codes('X99.9'))).toEqual({
      level: 'G0',
      conditions: [],
    });
  });
});
