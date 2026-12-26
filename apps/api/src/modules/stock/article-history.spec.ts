import { describe, expect, it } from '@jest/globals';
import {
  articleHistory,
  type HistoryBatch,
  type StockChange,
} from './article-history';

const pharmacy = { id: 'w1', code: 'FAR', name: 'Farmacia' };
const storage = { id: 'w2', code: 'BOD', name: 'Bodega' };
const lot = (
  id: string,
  stock: number,
  over: Partial<HistoryBatch> = {},
): HistoryBatch => ({
  id,
  lotNumber: `L-${id}`,
  expirationDate: '2040-01-01',
  stock,
  warehouse: pharmacy,
  ...over,
});
const at = (day: number, hour = 12) =>
  new Date(Date.UTC(2026, 0, day, hour, 0, 0));
const change = (
  id: string,
  batchId: string,
  quantity: number,
  day: number,
  over: Partial<StockChange> = {},
): StockChange => ({
  id,
  kind: 'RECEPTION',
  at: at(day),
  reference: { id: `ref-${id}`, number: day },
  movementType: null,
  batchId,
  quantity,
  ...over,
});

const summary = (lines: ReturnType<typeof articleHistory>) =>
  lines.map(({ kind, quantity, balance }) => [kind, quantity, balance]);

describe('the history of an article', () => {
  it('lists the changes newest first with the balance after each, down to the opening balance', () => {
    const lines = articleHistory(
      [lot('a', 12)],
      [
        change('out', 'a', -3, 3, { kind: 'DISPATCH' }),
        change('in', 'a', 10, 2),
      ],
      {},
    );

    expect(summary(lines)).toEqual([
      ['DISPATCH', -3, 12],
      ['RECEPTION', 10, 15],
      ['OPENING', 5, 5],
    ]);
    expect(lines[0]).toEqual({
      id: 'out',
      kind: 'DISPATCH',
      at: at(3),
      reference: { id: 'ref-out', number: 3 },
      movementType: null,
      warehouse: pharmacy,
      lotNumber: 'L-a',
      expirationDate: '2040-01-01',
      quantity: -3,
      balance: 12,
    });
    expect(lines[2]).toEqual({
      id: 'opening',
      kind: 'OPENING',
      at: null,
      reference: null,
      movementType: null,
      warehouse: null,
      lotNumber: null,
      expirationDate: null,
      quantity: 5,
      balance: 5,
    });
  });

  it('answers only the opening balance when nothing was recorded', () => {
    expect(summary(articleHistory([lot('a', 7)], [], {}))).toEqual([
      ['OPENING', 7, 7],
    ]);
    expect(summary(articleHistory([], [], {}))).toEqual([['OPENING', 0, 0]]);
  });

  it('counts only the lots of the warehouse and the lot asked for', () => {
    const batches = [
      lot('a', 4),
      lot('b', 6, { warehouse: storage, lotNumber: 'L-a' }),
      lot('c', 9, { lotNumber: 'OTHER' }),
    ];
    const changes = [
      change('a', 'a', 4, 1),
      change('b', 'b', 2, 2),
      change('c', 'c', 1, 3),
    ];

    expect(
      summary(articleHistory(batches, changes, { warehouseId: 'w2' })),
    ).toEqual([
      ['RECEPTION', 2, 6],
      ['OPENING', 4, 4],
    ]);
    expect(
      summary(articleHistory(batches, changes, { lotNumber: 'L-a' })),
    ).toEqual([
      ['RECEPTION', 2, 10],
      ['RECEPTION', 4, 8],
      ['OPENING', 4, 4],
    ]);
  });

  it('opens a period with the balance held when it starts and leaves later changes out', () => {
    const lines = articleHistory(
      [lot('a', 20)],
      [
        change('before', 'a', 5, 1),
        change('first', 'a', 2, 2, { at: at(2, 0) }),
        change('last', 'a', -1, 3, { kind: 'DISPATCH' }),
        change('after', 'a', 4, 4, { at: at(4, 0) }),
      ],
      { since: at(2, 0), before: at(4, 0) },
    );

    expect(summary(lines)).toEqual([
      ['DISPATCH', -1, 16],
      ['RECEPTION', 2, 17],
      ['OPENING', 15, 15],
    ]);
  });

  it('takes units out before putting them back at the same instant', () => {
    const lines = articleHistory(
      [lot('a', 0), lot('b', 5, { warehouse: storage })],
      [
        change('arrives', 'b', 5, 2, { kind: 'MOVEMENT' }),
        change('leaves', 'a', -5, 2, { kind: 'MOVEMENT' }),
      ],
      {},
    );

    expect(summary(lines)).toEqual([
      ['MOVEMENT', 5, 5],
      ['MOVEMENT', -5, 0],
      ['OPENING', 5, 5],
    ]);
  });
});
