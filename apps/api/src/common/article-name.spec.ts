import { describe, expect, it } from '@jest/globals';
import { articleLabel, compareArticles } from './article-name';

const article = (
  name: string,
  strength: string | null = null,
  form: string | null = null,
  code = 'A',
) => ({ name, strength, form, code });

describe('the name of an article', () => {
  it('always carries the strength and the form it has', () => {
    expect(articleLabel(article('Paracetamol', '500 mg', 'comprimidos'))).toBe(
      'Paracetamol 500 mg comprimidos',
    );
    expect(articleLabel(article('Losartán', '50 mg'))).toBe('Losartán 50 mg');
    expect(articleLabel(article('Gasa', null, 'sobre'))).toBe('Gasa sobre');
    expect(articleLabel(article('Guante de práctica'))).toBe(
      'Guante de práctica',
    );
  });

  it('orders by name and then from the lowest strength', () => {
    const rows = [
      article('Losartán', '100 mg'),
      article('Ácido fólico', '5 mg'),
      article('Losartán', '50 mg', null, 'C'),
      article('Losartán', '50 mg', null, 'B'),
    ];
    expect(
      rows
        .sort(compareArticles)
        .map((row) => `${articleLabel(row)} ${row.code}`),
    ).toEqual([
      'Ácido fólico 5 mg A',
      'Losartán 50 mg B',
      'Losartán 50 mg C',
      'Losartán 100 mg A',
    ]);
  });

  it('orders strengths with decimals and thousands by their value', () => {
    const inOrder = [
      '0,005 mg',
      '0.125 mg',
      '0,25 mg',
      '0,5 mg',
      '1 mg',
      '2.5 mg',
      '600.000 UI',
      '1.200.000 UI',
    ];
    expect(
      [...inOrder]
        .reverse()
        .map((strength) => article('Sintético', strength))
        .sort(compareArticles)
        .map((row) => row.strength),
    ).toEqual(inOrder);
  });
});
