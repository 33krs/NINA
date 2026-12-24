import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PHARMACY_VIEWS,
  STOCK_PATH,
  articleKindLabel,
  calendarDate,
  filterStock,
  lotStatus,
  pharmacyViewFromSearch,
} from '../src/lib/pharmacy.ts';

test('the pharmacy has three views, all on the one served page', () => {
  assert.deepEqual(PHARMACY_VIEWS, [
    { id: 'stock', label: 'Stock', href: '/app/pharmacy' },
    {
      id: 'receptions',
      label: 'Recepciones',
      href: '/app/pharmacy?view=receptions',
    },
    {
      id: 'catalog',
      label: 'Catálogo y bodegas',
      href: '/app/pharmacy?view=catalog',
    },
  ]);
  assert.equal(pharmacyViewFromSearch(null), 'stock');
  assert.equal(pharmacyViewFromSearch('receptions'), 'receptions');
  assert.equal(pharmacyViewFromSearch('catalog'), 'catalog');
  for (const other of ['', 'stock', 'nope', 'constructor', 'Catalog'])
    assert.equal(pharmacyViewFromSearch(other), 'stock', other);
  assert.equal(STOCK_PATH, '/stock');
});

test('a calendar day is written day-month-year, and other text is kept', () => {
  assert.equal(calendarDate('2040-01-31'), '31-01-2040');
  assert.equal(calendarDate('pronto'), 'pronto');
});

test('an article is called a medication or a supply', () => {
  assert.equal(articleKindLabel('MEDICATION'), 'Medicamento');
  assert.equal(articleKindLabel('SUPPLY'), 'Insumo');
});

const entry = (name, code) => ({ article: { name, code } });

test('the stock is searched by name or code, without minding case or accents', () => {
  const entries = [
    entry('Ácido fólico', 'MED-1'),
    entry('Guantes', 'INS-9'),
    entry('Ibuprofeno', 'MED-2'),
  ];
  const names = (query) =>
    filterStock(entries, query).map(({ article }) => article.name);
  assert.deepEqual(names(''), ['Ácido fólico', 'Guantes', 'Ibuprofeno']);
  assert.deepEqual(names('   '), ['Ácido fólico', 'Guantes', 'Ibuprofeno']);
  assert.deepEqual(names('acido'), ['Ácido fólico']);
  assert.deepEqual(names(' FÓLICO '), ['Ácido fólico']);
  assert.deepEqual(names('med-'), ['Ácido fólico', 'Ibuprofeno']);
  assert.deepEqual(names('nada'), []);
});

const lot = (over = {}, warehouse = {}) => ({
  expired: false,
  dispensable: true,
  ...over,
  warehouse: { isActive: true, storageOnly: false, ...warehouse },
});

test('a lot says why it cannot be delivered, expiry first', () => {
  assert.equal(lotStatus(lot()), '');
  assert.equal(
    lotStatus(lot({ expired: true, dispensable: false }, { isActive: false })),
    'Vencido',
  );
  assert.equal(
    lotStatus(lot({ dispensable: false }, { isActive: false })),
    'Bodega inactiva',
  );
  assert.equal(
    lotStatus(lot({ dispensable: false }, { storageOnly: true })),
    'Bodega de almacenamiento',
  );
  assert.equal(lotStatus(lot({ dispensable: false })), 'No entregable');
});
