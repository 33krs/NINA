import { describe, expect, it } from '@jest/globals';
import { diagnosisByCode, searchDiagnoses } from './diagnosis-catalog';

describe('the diagnosis catalog search, more spellings', () => {
  it.each([
    'hipertensión',
    'HIPERTENSIÓN',
    'hipertension',
    'hipertensión', // decomposed accent, as some keyboards and pastes produce it
    '  hipertension\t',
  ])('finds hypertension with %p', (search) => {
    expect(searchDiagnoses(search).map((diagnosis) => diagnosis.code)).toEqual([
      'I10',
    ]);
  });

  it('finds a name with ñ spelled with or without it', () => {
    expect(searchDiagnoses('estreñimiento').map((d) => d.code)).toEqual([
      'K59.0',
    ]);
    expect(searchDiagnoses('estrenimiento').map((d) => d.code)).toEqual([
      'K59.0',
    ]);
  });

  it.each(['.*(', '\\', '[', '%', '_'])(
    'treats %p as plain text, never as a pattern',
    (search) => {
      expect(searchDiagnoses(search)).toEqual([]);
    },
  );

  it('does not find a code by a lookalike or padded spelling when looking it up for a write', () => {
    for (const code of [
      'j00',
      ' J00',
      'J00 ',
      'J00\n',
      'Ｊ００',
      'E119',
      '__proto__',
    ])
      expect(diagnosisByCode(code)).toBeUndefined();
  });
});
