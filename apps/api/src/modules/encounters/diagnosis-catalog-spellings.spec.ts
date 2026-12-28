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
    // The frequent one comes before every other kind of hypertension.
    expect(searchDiagnoses(search)[0].code).toBe('I10');
  });

  it('finds a name with ñ spelled with or without it', () => {
    expect(searchDiagnoses('estreñimiento')[0].code).toBe('K59.0');
    expect(searchDiagnoses('estrenimiento')[0].code).toBe('K59.0');
  });

  it.each(['.*(', '\\', '[', '%', '_'])(
    'treats %p as plain text, never as a pattern',
    (search) => {
      // Some titles hold the character: only those are found.
      for (const { name } of searchDiagnoses(search))
        expect(name).toContain(search);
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
