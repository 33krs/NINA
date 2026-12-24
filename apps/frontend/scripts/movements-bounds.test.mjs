// S10 and S11: the edges of the expiry alert and of the movement form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chileDay } from '../src/lib/agenda.ts';
import {
  MAX_MOVEMENT_LINES,
  emptyMovementDraft,
  expiringLots,
  expiryText,
  loweredQuantity,
  movementInput,
  offeredLots,
} from '../src/lib/movements.ts';

const entry = (batches) => ({
  article: { id: 'a', code: 'A', name: 'Alcohol' },
  batches,
});
const lot = (id, over = {}) => ({
  id,
  warehouse: { id: 'w1', code: 'W1', name: 'Bodega w1' },
  lotNumber: id,
  expirationDate: '2099-01-01',
  stock: 3,
  expired: false,
  dispensable: true,
  ...over,
});
const dayPlus = (day, days) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

test('the alert keeps the 90-day edge across the clock changes of Chile', () => {
  // From a day of each half of the year, so the window crosses a clock change.
  for (const today of [
    '2026-03-01',
    '2026-08-01',
    '2026-12-31',
    '2028-02-28',
  ]) {
    const listed = expiringLots(
      [
        entry(
          [-100, -1, 0, 1, 89, 90, 91].map((days) =>
            lot(`d${days}`, { expirationDate: dayPlus(today, days) }),
          ),
        ),
      ],
      today,
    );
    assert.deepEqual(
      listed.map(({ days }) => days),
      [-100, -1, 0, 1, 89, 90],
      today,
    );
  }
  assert.equal(expiryText(-100), 'Caducó hace 100 días');
});

test('the day of the alert is the Chile day, not the UTC one', () => {
  // 02:30 UTC of 25 December is still 24 December in Santiago.
  assert.equal(chileDay(new Date('2026-12-25T02:30:00Z')), '2026-12-24');
  assert.equal(chileDay(new Date('2026-12-25T03:30:00Z')), '2026-12-25');
});

test('a movement takes up to 50 lots and a million units of each', () => {
  const lots = Array.from({ length: MAX_MOVEMENT_LINES + 1 }, (_, n) =>
    lot(`l${n}`, { stock: 2_000_000 }),
  );
  const offered = offeredLots([entry(lots)], 'w1', 'WASTE');
  const draft = (count, quantity) => ({
    ...emptyMovementDraft(),
    type: 'WASTE',
    reason: 'LOST',
    originWarehouseId: 'w1',
    lines: offered
      .slice(0, count)
      .map(({ batchId }) => ({ batchId, quantity })),
  });
  assert.equal(movementInput(draft(50, '1000000'), offered).ok, true);
  assert.equal(movementInput(draft(51, '1'), offered).ok, false);
  assert.equal(movementInput(draft(1, '1000001'), offered).ok, false);
  assert.equal(loweredQuantity('1000001', 2_000_000), '1000000');
  assert.equal(loweredQuantity(' 9 ', 3), '3');
  assert.equal(loweredQuantity('9', undefined), '9');
});
