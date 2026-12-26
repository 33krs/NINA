import { describe, expect, it } from '@jest/globals';
import { stockBalance } from './stock-balance';

const since = new Date('2030-03-01T03:00:00Z');
const before = new Date('2030-04-01T03:00:00Z');
const at = (day: string, quantity: number) => ({
  at: new Date(`${day}T12:00:00Z`),
  quantity,
});

describe('stockBalance', () => {
  it('works back from the stock of today to both ends of the period', () => {
    const changes = [
      at('2030-02-20', 7),
      at('2030-03-05', 10),
      at('2030-03-10', -4),
      at('2030-04-02', -1),
    ];

    expect(stockBalance(30, changes, since, before)).toEqual({
      opening: 25,
      entries: 10,
      exits: 4,
      closing: 31,
    });
  });

  it('holds all period long what no record explains', () => {
    expect(stockBalance(8, [], since, before)).toEqual({
      opening: 8,
      entries: 0,
      exits: 0,
      closing: 8,
    });
  });

  it('counts the first instant of the period and not the first one after', () => {
    const changes = [
      { at: since, quantity: 5 },
      { at: before, quantity: 3 },
    ];

    expect(stockBalance(8, changes, since, before)).toEqual({
      opening: 0,
      entries: 5,
      exits: 0,
      closing: 5,
    });
  });
});
