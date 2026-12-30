import { describe, expect, it } from '@jest/globals';
import { DIAGNOSIS_CATALOG } from '../encounters/diagnosis-catalog';
import { GES_PROBLEMS, gesGuarantees, gesProblemFor } from './ges';

const codes = (...list: string[]) => list.map((code) => ({ code }));

describe('GES_PROBLEMS', () => {
  it('maps exactly the five conditions the sources confirm, each of the catalog', () => {
    expect([...GES_PROBLEMS.keys()].sort()).toEqual([
      'E03',
      'E11',
      'F32',
      'I10',
      'J18',
    ]);
    for (const category of GES_PROBLEMS.keys())
      expect(
        DIAGNOSIS_CATALOG.some(({ code }) => code.startsWith(category)),
      ).toBe(true);
  });

  it('covers every variant of a condition, and no other one', () => {
    for (const code of ['E11.0', 'E11.2', 'E11.9'])
      expect(gesProblemFor(code, 40)).toBe('Diabetes mellitus tipo 2');
    expect(gesProblemFor('F32.2', 40)).not.toBeNull();
    expect(gesProblemFor('E10.9', 40)).toBeNull();
    expect(gesProblemFor('F33.0', 40)).toBeNull();
  });

  it('leaves out asthma and COPD, whose criteria could not be confirmed', () => {
    expect(GES_PROBLEMS.has('J45')).toBe(false);
    expect(GES_PROBLEMS.has('J44')).toBe(false);
  });
});

describe('gesProblemFor', () => {
  it('guarantees hypertension, depression and hypothyroidism from 15 years', () => {
    expect(gesProblemFor('I10', 15)).toBe(
      'Hipertensión arterial primaria o esencial en personas de 15 años y más',
    );
    expect(gesProblemFor('F32.0', 15)).toBe(
      'Depresión en personas de 15 años y más',
    );
    expect(gesProblemFor('E03.9', 15)).toBe(
      'Hipotiroidismo en personas de 15 años y más',
    );
  });

  it('does not guarantee them the year before', () => {
    for (const code of ['I10', 'F32.0', 'E03.9'])
      expect(gesProblemFor(code, 14)).toBeNull();
  });

  it('guarantees outpatient community-acquired pneumonia from 65 years, not before', () => {
    expect(gesProblemFor('J18.9', 64)).toBeNull();
    expect(gesProblemFor('J18.9', 65)).toBe(
      'Neumonía adquirida en la comunidad de manejo ambulatorio en personas de 65 años y más',
    );
    expect(gesProblemFor('J18.9', 90)).not.toBeNull();
  });

  it('models no age limit for type 2 diabetes', () => {
    expect(gesProblemFor('E11.9', 10)).toBe('Diabetes mellitus tipo 2');
    expect(gesProblemFor('E11.9', 70)).toBe('Diabetes mellitus tipo 2');
  });

  it('answers null for a code with no guarantee, a code outside the catalog and an unknown age', () => {
    expect(gesProblemFor('R51', 40)).toBeNull();
    expect(gesProblemFor('J45.9', 40)).toBeNull();
    expect(gesProblemFor('X99.9', 40)).toBeNull();
    expect(gesProblemFor('I10', -1)).toBeNull();
  });
});

describe('gesGuarantees', () => {
  it('is empty for no active problems', () => {
    expect(gesGuarantees([], 40)).toEqual([]);
  });

  it('answers the covered problems with their name and GES problem, ordered by code', () => {
    expect(gesGuarantees(codes('I10', 'R51', 'E11.9'), 40)).toEqual([
      {
        code: 'E11.9',
        name: 'Diabetes mellitus tipo 2, sin complicaciones',
        gesProblem: 'Diabetes mellitus tipo 2',
      },
      {
        code: 'I10',
        name: 'Hipertensión esencial (primaria)',
        gesProblem:
          'Hipertensión arterial primaria o esencial en personas de 15 años y más',
      },
    ]);
  });

  it('drops what the age does not cover', () => {
    expect(
      gesGuarantees(codes('I10', 'E11.9', 'J18.9'), 14).map(({ code }) => code),
    ).toEqual(['E11.9']);
    expect(
      gesGuarantees(codes('I10', 'J18.9'), 65).map(({ code }) => code),
    ).toEqual(['I10', 'J18.9']);
  });

  it('answers a code once even if it were listed twice', () => {
    expect(gesGuarantees(codes('I10', 'I10'), 40)).toHaveLength(1);
  });
});
