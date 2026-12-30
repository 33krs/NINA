import { describe, expect, it } from '@jest/globals';
import {
  DIAGNOSIS_CATALOG,
  DIAGNOSIS_CODE_PATTERN,
  DIAGNOSIS_SEARCH_LIMIT,
  diagnosisRefViolation,
  FREQUENT_DIAGNOSES,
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
    expect(diagnosisByCode('X99.9')).toBeUndefined();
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
    expect(searchDiagnoses('HIPERTENSIÓN esencial')[0].code).toBe('I10');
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
    expect(searchDiagnoses(undefined)[0]).toEqual(FREQUENT_DIAGNOSES[0]);
  });

  it('answers nothing for a search that matches nothing', () => {
    expect(searchDiagnoses('zzzz')).toEqual([]);
  });

  it('holds the adult diagnoses of the whole list, not those of a newborn or of how it happened', () => {
    expect(DIAGNOSIS_CATALOG.length).toBeGreaterThan(8000);
    for (const code of [
      'E11.2',
      'I15.0',
      'K35.8',
      'M79.7',
      'N18.3',
      'O10.0',
      'S52.5',
      'U07.1',
      'Z72.0',
    ])
      expect(diagnosisByCode(code)).toBeDefined();
    for (const code of ['P07.3', 'V01.1', 'W19', 'X60', 'Y83.1', 'R95.0'])
      expect(diagnosisByCode(code)).toBeUndefined();
  });

  it('keeps the frequent names, and writes the rest as they are read', () => {
    expect(diagnosisByCode('I10')?.name).toBe(
      'Hipertensión esencial (primaria)',
    );
    expect(diagnosisByCode('E11.2')?.name).toBe(
      'Diabetes mellitus no insulinodependiente con complicaciones renales',
    );
    expect(diagnosisByCode('C86.1')?.name).toBe(
      'Linfoma hepatoesplénico de células T',
    );
    expect(diagnosisByCode('U07.1')?.name).toBe('COVID-19, virus identificado');
    for (const { name } of DIAGNOSIS_CATALOG)
      expect(name).not.toMatch(/[†*]|\s\s|^\p{Ll}/u);
  });

  it('finds diabetes by its type, as it is called', () => {
    expect(searchDiagnoses('diabetes tipo 2')[0].code).toBe('E11.9');
    expect(searchDiagnoses('diabetes tipo 1').map((d) => d.code)).toContain(
      'E10.9',
    );
    expect(searchDiagnoses('diabetes renales').map((d) => d.code)).toEqual(
      expect.arrayContaining(['E10.2', 'E11.2']),
    );
  });

  it('puts a name written in full first, then the frequent ones, then whole words', () => {
    expect(searchDiagnoses('fibromialgia')[0].code).toBe('M79.7');
    expect(searchDiagnoses('asma')[0].code).toBe('J45.9');
    const gout = searchDiagnoses('gota').map((d) => d.code);
    expect(gout[0].startsWith('M10')).toBe(true);
  });

  it('names N32.1 as the vesicointestinal fistula, not as the pre-eclampsia of O11', () => {
    expect(diagnosisByCode('N32.1')?.name).toBe('Fístula vesicointestinal');
    expect(
      searchDiagnoses('preeclampsia').map(({ code }) => code),
    ).not.toContain('N32.1');
  });

  it('finds a frequent diagnosis by its CIE-10 title too, and takes that title for its code', () => {
    const title =
      'Diabetes mellitus no insulinodependiente sin mención de complicación';

    expect(searchDiagnoses(title)[0].code).toBe('E11.9');
    expect(
      diagnosisRefViolation({ text: title }, 'code', 'text'),
    ).not.toBeNull();
  });

  it('finds depression as it is called', () => {
    expect(searchDiagnoses('depresión').map(({ code }) => code)).toEqual(
      expect.arrayContaining(['F32.0', 'F32.9', 'F33.0']),
    );
  });

  it('writes the letter of a type, a group or a vitamin in capitals', () => {
    expect(diagnosisByCode('B16.9')?.name).toContain('tipo B,');
    expect(diagnosisByCode('A40.0')?.name).toContain('grupo A');
    expect(diagnosisByCode('E55.9')?.name).toContain('vitamina D');
    expect(diagnosisByCode('F53.1')?.name).toContain(' graves,');
    expect(diagnosisByCode('A01.2')?.name).toContain('paratifoidea B');
    expect(diagnosisByCode('D81.1')?.name).toContain('linfocitopenia T y B');
    expect(diagnosisByCode('E67.3')?.name).toContain('Hipervitaminosis D');
    expect(diagnosisByCode('L22')?.name).toBe('Dermatitis del pañal');
    expect(diagnosisByCode('R62.8')).toBeDefined();
    expect(diagnosisByCode('C91.6')?.name).toContain('tipo T');
  });
});
