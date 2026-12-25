import { describe, expect, it } from '@jest/globals';
import { posologyTotal, type Posology } from './posology';

const every = (
  dose: number,
  every: number,
  everyUnit: Posology['everyUnit'],
  duration: number,
  durationUnit: Posology['durationUnit'],
): Posology => ({ dose, every, everyUnit, duration, durationUnit });

describe('posologyTotal', () => {
  it.each<[string, Posology, number]>([
    ['1 every 8 hours for 7 days', every(1, 8, 'HOUR', 7, 'DAY'), 21],
    ['half every 12 hours for 30 days', every(0.5, 12, 'HOUR', 30, 'DAY'), 30],
    ['every 30 minutes for 2 hours', every(1, 30, 'MINUTE', 2, 'HOUR'), 4],
    ['daily for 1 month', every(1, 1, 'DAY', 1, 'MONTH'), 30],
    ['weekly for 10 days', every(1, 1, 'WEEK', 10, 'DAY'), 2],
    ['monthly for 6 months', every(1, 1, 'MONTH', 6, 'MONTH'), 6],
    ['an interval longer than it lasts', every(2, 1, 'MONTH', 7, 'DAY'), 2],
    ['part of a unit', every(0.25, 6, 'HOUR', 1, 'DAY'), 1],
    ['a total that is not whole', every(0.5, 1, 'DAY', 3, 'DAY'), 2],
    // 0.07 * 100 is 7.000000000000001 in floating point.
    ['decimals that float badly', every(0.07, 1, 'DAY', 100, 'DAY'), 7],
    ['0.29, 100 times', every(0.29, 1, 'DAY', 100, 'DAY'), 29],
    ['0.57, 100 times', every(0.57, 1, 'DAY', 100, 'DAY'), 57],
    ['1.1, 10 times', every(1.1, 1, 'DAY', 10, 'DAY'), 11],
    ['just under the limit', every(1.01, 1, 'DAY', 990, 'DAY'), 1000],
    ['just over the limit', every(1.02, 1, 'DAY', 981, 'DAY'), 1001],
  ])('takes %s', (_label, posology, total) => {
    expect(posologyTotal(posology)).toBe(total);
  });

  it('counts "vez" as that many applications', () => {
    expect(posologyTotal({ dose: 1, duration: 3, durationUnit: 'TIMES' })).toBe(
      3,
    );
  });
});
