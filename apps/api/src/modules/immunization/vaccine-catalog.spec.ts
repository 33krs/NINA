import { describe, expect, it } from '@jest/globals';
import { VACCINES, findVaccine, vaccineName } from './vaccine-catalog';

describe('the vaccine catalogue', () => {
  it('has every programmatic vaccine and campaign of the 2026 calendar once', () => {
    expect(VACCINES.map(({ code }) => code)).toEqual([
      'BCG',
      'HEPB',
      'HEXAVALENT',
      'PCV',
      'MENB',
      'MMR',
      'MENACWY',
      'HEPA',
      'VARICELLA',
      'YELLOW_FEVER',
      'DTPA',
      'HPV',
      'PPSV23',
      'INFLUENZA',
      'COVID19',
      'RSV',
      'MPOX',
    ]);
    for (const { name, when } of VACCINES) {
      expect(name).not.toBe('');
      expect(when).not.toBe('');
    }
  });

  it('knows a code whatever its case and outer spaces', () => {
    expect(findVaccine(' hpv ')?.code).toBe('HPV');
    expect(vaccineName('hexavalent')).toBe('Hexavalente');
  });

  it('calls anything else what was written', () => {
    expect(findVaccine('Antirrábica')).toBeUndefined();
    expect(vaccineName('Antirrábica')).toBe('Antirrábica');
  });
});
