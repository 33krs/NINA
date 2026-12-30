import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  articleIdFromSearch,
  emptyHistoryFilters,
  historyDetail,
  historyHref,
  historyPath,
  historyUnits,
} from '../src/lib/article-history.ts';
import { ignoredDates } from '../src/lib/movements.ts';

const ID = '00000000-0000-4000-8000-0000000000a1';

test('the history asks only for the filters that are written', () => {
  assert.equal(
    historyPath(ID, emptyHistoryFilters(), 1),
    `/stock/${ID}/history?page=1`,
  );
  assert.equal(
    historyPath(
      ID,
      {
        warehouseId: ID,
        lotNumber: '  L 1 ',
        from: '2026-01-01',
        to: '2026-01-31',
      },
      2,
    ),
    `/stock/${ID}/history?page=2&warehouseId=${ID}&lotNumber=L+1&from=2026-01-01&to=2026-01-31`,
  );
});

test('a date being typed or a blank lot is not sent, and the date is told', () => {
  const filters = {
    ...emptyHistoryFilters(),
    lotNumber: '   ',
    from: '0002-01-01',
  };

  assert.equal(historyPath(ID, filters, 1), `/stock/${ID}/history?page=1`);
  assert.deepEqual(ignoredDates(filters), ['Desde']);
});

test('the stock of an article links to its history', () => {
  assert.equal(historyHref(ID), `/app/pharmacy?view=history&article=${ID}`);
  assert.equal(articleIdFromSearch(ID), ID);
  for (const other of [null, '', 'abc', `${ID}/..`])
    assert.equal(articleIdFromSearch(other), null, String(other));
});

test('each line says what made it, by its number', () => {
  const reference = { id: ID, number: 7 };
  const line = (kind, movementType = null) => ({
    kind,
    movementType,
    reference: kind === 'OPENING' ? null : reference,
  });

  assert.equal(historyDetail(line('OPENING')), 'Saldo inicial');
  assert.equal(historyDetail(line('RECEPTION')), 'Recepción N.º 7');
  assert.equal(historyDetail(line('DISPATCH')), 'Despacho de la receta N.º 7');
  assert.equal(
    historyDetail(line('REVERSAL')),
    'Despacho deshecho de la receta N.º 7',
  );
  assert.equal(
    historyDetail(line('MOVEMENT', 'TRANSFER')),
    'Traspaso por Almacenamiento N.º 7',
  );
  assert.equal(
    historyDetail(line('ANNULMENT', 'WASTE')),
    'Anulación: Registrar Mermas N.º 7',
  );
});

test('units are written as an entry or an exit; the opening balance is neither', () => {
  assert.deepEqual(historyUnits({ kind: 'RECEPTION', quantity: 10 }), [10, '']);
  assert.deepEqual(historyUnits({ kind: 'DISPATCH', quantity: -4 }), ['', 4]);
  assert.deepEqual(historyUnits({ kind: 'OPENING', quantity: 5 }), ['', '']);
});
