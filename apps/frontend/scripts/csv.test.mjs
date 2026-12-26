import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allPages, csvText } from '../src/lib/csv.ts';
import { historyTable } from '../src/lib/article-history.ts';

test('a CSV opens in Excel: BOM, semicolons, CRLF, quoted text, bare numbers', () => {
  assert.equal(
    csvText({
      columns: ['Artículo', 'Saldo'],
      rows: [
        ['Gasa; 10 cm', 5],
        ['Suero "A"\nfrasco', -3],
        ['', 0],
      ],
    }),
    '\uFEFF"Artículo";"Saldo"\r\n"Gasa; 10 cm";5\r\n"Suero ""A""\nfrasco";-3\r\n"";0\r\n',
  );
});

test('text a spreadsheet would run as a formula is kept as text', () => {
  for (const value of ['=1+1', '+1', '-1', '@A1', '\t=1', '\r=1'])
    assert.ok(
      csvText({ columns: ['A'], rows: [[value]] }).includes(`"'${value}"`),
      JSON.stringify(value),
    );
});

test('every page is read, and a line that moved between pages is kept once', async () => {
  const pages = [
    [{ id: 'a' }, { id: 'b' }],
    [{ id: 'b' }, { id: 'c' }],
    [{ id: 'd' }],
  ];
  const asked = [];
  const items = await allPages(async (page) => {
    asked.push(page);
    return { items: pages[page - 1], meta: { total: 5, page, pageSize: 2 } };
  });
  assert.deepEqual(asked, [1, 2, 3]);
  assert.deepEqual(
    items.map(({ id }) => id),
    ['a', 'b', 'c', 'd'],
  );
  assert.deepEqual(
    await allPages(async () => ({
      items: [],
      meta: { total: 0, page: 1, pageSize: 2 },
    })),
    [],
  );
});

test('the history of an article is exported line by line with its balance', () => {
  const table = historyTable([
    {
      id: '1',
      kind: 'OPENING',
      at: null,
      reference: null,
      movementType: null,
      warehouse: null,
      lotNumber: null,
      expirationDate: null,
      quantity: 4,
      balance: 4,
    },
    {
      id: '2',
      kind: 'DISPATCH',
      at: '2026-03-02T15:30:00.000Z',
      reference: { id: 'p', number: 8 },
      movementType: null,
      warehouse: { id: 'w', code: 'F', name: 'Bodega de farmacia' },
      lotNumber: 'L1',
      expirationDate: '2027-01-31',
      quantity: -3,
      balance: 1,
    },
  ]);
  assert.deepEqual(table.columns, [
    'Fecha',
    'Detalle',
    'Bodega',
    'Lote',
    'Vencimiento',
    'Entrada',
    'Salida',
    'Saldo',
  ]);
  assert.deepEqual(table.rows, [
    ['', 'Saldo inicial', '', '', '', '', '', 4],
    [
      '02-03-2026 12:30',
      'Despacho de la receta N.º 8',
      'Bodega de farmacia',
      'L1',
      '31-01-2027',
      '',
      3,
      1,
    ],
  ]);
});
