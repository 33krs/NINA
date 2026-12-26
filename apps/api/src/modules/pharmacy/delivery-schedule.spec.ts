import { describe, expect, it } from '@jest/globals';
import {
  deliveryUnits,
  isPartlyReleased,
  nextDateAfter,
  releasedOn,
  scheduleOf,
  upcomingUnits,
} from './delivery-schedule';

const posology = {
  dose: 1,
  every: 12,
  everyUnit: 'HOUR' as const,
  duration: 6,
  durationUnit: 'MONTH' as const,
};

describe('deliveryUnits', () => {
  it.each([
    ['30 days of the posology', posology, 360, 60],
    ['rounded up to a whole unit', { ...posology, dose: 0.25 }, 90, 15],
    [
      'one dose of an interval over 30 days',
      { ...posology, every: 2, everyUnit: 'MONTH' as const },
      3,
      1,
    ],
    ['nothing to split when it fits in one delivery', posology, 60, null],
    [
      'nothing to split without a length of time',
      { dose: 1, duration: 90, durationUnit: 'TIMES' as const },
      90,
      null,
    ],
    ['nothing to split without a posology', undefined, 500, null],
  ])('takes %s', (_label, given, total, units) => {
    expect(deliveryUnits(given, total)).toBe(units);
  });
});

const item = { quantity: 150, released: 60, perDelivery: 60 };

describe('releasedOn', () => {
  it.each([
    ['before the first dispatch', null, 60],
    ['before the next date', '2030-01-02', 60],
    ['on the next date', '2030-01-01', 120],
    ['one delivery however late', '2029-01-01', 120],
  ])('releases %s', (_label, nextDay, released) => {
    expect(releasedOn(item, nextDay, '2030-01-01')).toBe(released);
  });

  it('never releases more than was prescribed', () => {
    expect(
      releasedOn({ ...item, released: 120 }, '2030-01-01', '2030-01-01'),
    ).toBe(150);
  });

  it('leaves an item delivered whole as it is', () => {
    const whole = { quantity: 150, released: null, perDelivery: null };

    expect(releasedOn(whole, '2030-01-01', '2030-01-01')).toBeNull();
  });
});

describe('upcomingUnits', () => {
  it.each([
    ['a whole delivery', 60, '2030-02-01', 60],
    ['what is left', 120, '2030-02-01', 30],
    ['nothing once all is released', 150, '2030-02-01', 0],
    ['nothing before the first dispatch', 60, null, 0],
    ['nothing for a date past the validity', 60, '2030-07-02', 0],
    ['a delivery on the last day', 60, '2030-07-01', 60],
    ['nothing of an item delivered whole', null, '2030-02-01', 0],
  ])('expects %s', (_label, released, nextDay, units) => {
    expect(upcomingUnits({ ...item, released }, nextDay, '2030-07-01')).toBe(
      units,
    );
  });
});

describe('scheduleOf', () => {
  it('reads an item delivered by periods as stored', () => {
    expect(
      scheduleOf({ ...posology, quantity: 360, releasedQuantity: 60 }),
    ).toEqual({ quantity: 360, released: 60, perDelivery: 60 });
  });

  it.each([null, undefined])('takes one released %s as whole', (released) => {
    expect(
      scheduleOf({ ...posology, quantity: 360, releasedQuantity: released }),
    ).toEqual({ quantity: 360, released: null, perDelivery: null });
  });
});

describe('isPartlyReleased', () => {
  it.each([
    ['one with deliveries left', 60, true],
    ['one released in full', 150, false],
    ['one delivered whole', null, false],
  ])('tells %s', (_label, released, expected) => {
    expect(isPartlyReleased({ ...item, released })).toBe(expected);
  });
});

describe('nextDateAfter', () => {
  it.each([
    ['keeps a date still to come', '2030-01-02', '2030-01-02'],
    ['counts 30 days once it came', '2030-01-01', '2030-01-31'],
    ['counts 30 days without one', null, '2030-01-31'],
  ])('%s', (_label, current, expected) => {
    expect(nextDateAfter(current, '2030-01-01', new Set())).toBe(expected);
  });

  it.each([
    ['the day before a closed one', ['2030-01-31'], '2030-01-30'],
    [
      'the day before several closed ones',
      ['2030-01-29', '2030-01-30', '2030-01-31'],
      '2030-01-28',
    ],
    ['the calculated day when another is closed', ['2030-01-30'], '2030-01-31'],
  ])('sets %s', (_label, closed, expected) => {
    expect(nextDateAfter(null, '2030-01-01', new Set(closed))).toBe(expected);
  });

  it('keeps the calculated day when every day until it is closed', () => {
    const closed = new Set(
      Array.from(
        { length: 30 },
        (_, day) => `2030-01-${String(day + 2).padStart(2, '0')}`,
      ),
    );
    expect(nextDateAfter(null, '2030-01-01', closed)).toBe('2030-01-31');
    closed.delete('2030-01-02');
    expect(nextDateAfter(null, '2030-01-01', closed)).toBe('2030-01-02');
  });

  it('does not move a date still to come, which pharmacy may have chosen', () => {
    expect(
      nextDateAfter('2030-01-10', '2030-01-01', new Set(['2030-01-10'])),
    ).toBe('2030-01-10');
  });
});
