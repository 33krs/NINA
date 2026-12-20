import { describe, expect, it } from '@jest/globals';
import {
  DIAGNOSIS_CATALOG,
  DIAGNOSIS_CODE_PATTERN,
  DIAGNOSIS_SEARCH_LIMIT,
  diagnosisByCode,
  searchDiagnoses,
} from './diagnosis-catalog';

describe('the diagnosis catalog', () => {
  it('holds CIE-10 codes of the database shape, each once, with a name', () => {
    const codes = DIAGNOSIS_CATALOG.map((diagnosis) => diagnosis.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const diagnosis of DIAGNOSIS_CATALOG) {
      expect(diagnosis.code).toMatch(DIAGNOSIS_CODE_PATTERN);
      expect(diagnosis.name.trim()).not.toBe('');
    }
    expect(DIAGNOSIS_CATALOG.length).toBeGreaterThan(30);
  });

  it('is sorted by code', () => {
    const codes = DIAGNOSIS_CATALOG.map((diagnosis) => diagnosis.code);
    expect(codes).toEqual([...codes].sort());
  });

  it('finds a diagnosis by its exact code only', () => {
    expect(diagnosisByCode('E11.9')).toEqual({
      code: 'E11.9',
      name: expect.stringContaining('Diabetes mellitus tipo 2'),
    });
    expect(diagnosisByCode('e11.9')).toBeUndefined();
    expect(diagnosisByCode('E11')).toBeUndefined();
    expect(diagnosisByCode('Z99.9')).toBeUndefined();
  });

  it('searches by code prefix, whatever the case', () => {
    const found = searchDiagnoses('e11').map((diagnosis) => diagnosis.code);
    expect(found).toContain('E11.9');
    expect(searchDiagnoses('E11.9')[0].code).toBe('E11.9');
    expect(searchDiagnoses('i1').map((diagnosis) => diagnosis.code)).toEqual(
      expect.arrayContaining(['I10']),
    );
  });

  it('searches by name, ignoring accents and case, every word must match', () => {
    expect(searchDiagnoses('hipertension').map((d) => d.code)).toContain('I10');
    expect(searchDiagnoses('HIPERTENSIÓN esencial').map((d) => d.code)).toEqual(
      ['I10'],
    );
    expect(searchDiagnoses('lumbago')[0].code).toBe('M54.5');
    expect(searchDiagnoses('diabetes hipertension')).toEqual([]);
  });

  it('puts the code matches before the name matches', () => {
    // "i10" is the code of hypertension and not part of any name.
    expect(searchDiagnoses('i10')[0].code).toBe('I10');
  });

  it('answers at most 20, and the first 20 when there is nothing to search', () => {
    expect(DIAGNOSIS_SEARCH_LIMIT).toBe(20);
    expect(searchDiagnoses(undefined)).toHaveLength(20);
    expect(searchDiagnoses('')).toHaveLength(20);
    expect(searchDiagnoses('   ')).toHaveLength(20);
    expect(searchDiagnoses('a').length).toBeLessThanOrEqual(20);
    expect(searchDiagnoses(undefined)[0]).toEqual(DIAGNOSIS_CATALOG[0]);
  });

  it('answers nothing for a search that matches nothing', () => {
    expect(searchDiagnoses('zzzz')).toEqual([]);
  });
});
