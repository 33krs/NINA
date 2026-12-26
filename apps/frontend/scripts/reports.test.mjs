import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  belowStockTable,
  consumptionTable,
  defaultPeriod,
  dispatchedPath,
  dispatchedTable,
  movementsReportPath,
  movementsTable,
  pendingPath,
  pendingTable,
  periodProblem,
  reportDocument,
  reportFileName,
  REPORTS,
} from '../src/lib/reports.ts';
import { PHARMACY_VIEWS, pharmacyViewFromSearch } from '../src/lib/pharmacy.ts';

test('the reports are a view of pharmacy, named as in the manual', () => {
  assert.equal(pharmacyViewFromSearch('reports'), 'reports');
  assert.ok(PHARMACY_VIEWS.some(({ label }) => label === 'Informes'));
  assert.deepEqual(
    REPORTS.map(([, label]) => label),
    [
      'Artículos bajo stock crítico',
      'Artículos bajo stock mínimo',
      'Artículos despachados de recetas',
      'Informe por tipos de movimiento',
      'Informe de recetas pendientes',
      'Consumo v/s stock actual',
    ],
  );
});

test('a period starts as the month so far, on the Chile clock', () => {
  // 02:00 UTC of the 1st is still the last day of May in Chile.
  assert.deepEqual(defaultPeriod(new Date('2026-06-01T02:00:00Z')), {
    from: '2026-05-01',
    to: '2026-05-31',
  });
});

test('a period the API would refuse is told and not asked', () => {
  const problem = (from, to) => periodProblem({ from, to });
  assert.equal(problem('2036-01-01', '2036-12-31'), '');
  assert.match(problem('', '2026-01-31'), /las dos fechas/);
  assert.match(problem('0020-01-01', '2026-01-31'), /las dos fechas/);
  assert.match(problem('2026-02-01', '2026-01-31'), /posterior/);
  assert.match(problem('2026-01-01', '2027-01-02'), /un año/);
});

test('the paths of the reports carry their filters', () => {
  const period = { from: '2026-01-01', to: '2026-01-31' };
  assert.equal(
    dispatchedPath(period),
    '/reports/dispatched?from=2026-01-01&to=2026-01-31',
  );
  assert.equal(
    movementsReportPath(period, ''),
    '/reports/movements?from=2026-01-01&to=2026-01-31',
  );
  assert.equal(
    movementsReportPath(period, 'WASTE'),
    '/reports/movements?from=2026-01-01&to=2026-01-31&type=WASTE',
  );
  assert.equal(pendingPath(2), '/prescriptions?state=PARTIAL&page=2');
});

const entry = (name, available, over = {}) => ({
  article: {
    id: name,
    code: name.toUpperCase(),
    name,
    kind: 'MEDICATION',
    isActive: true,
    minimumStock: 10,
    criticalStock: 5,
    ...over,
  },
  total: available,
  eligible: available,
  reserved: 0,
  available,
  batches: [],
});
const stock = [
  entry('Zinc', 7),
  entry('Aspirina', 5),
  entry('Yodo', 10),
  entry('Gasa', 0, { isActive: false }),
  entry('Suero', 0, { minimumStock: null, criticalStock: null }),
];

test('below critical and below minimum stock, inactive articles aside', () => {
  const critical = belowStockTable(stock, 'critical');
  assert.deepEqual(critical.columns, [
    'Código',
    'Artículo',
    'Tipo',
    'Stock disponible',
    'Stock mínimo',
    'Stock crítico',
  ]);
  assert.deepEqual(critical.rows, [
    ['ASPIRINA', 'Aspirina', 'Medicamento', 5, 10, 5],
  ]);
  // Under the minimum is the whole list, the critical ones too.
  assert.deepEqual(
    belowStockTable(stock, 'minimum').rows.map((row) => row[1]),
    ['Aspirina', 'Zinc'],
  );
});

const medication = (name) => ({
  id: name,
  code: name.toUpperCase(),
  name,
  kind: 'MEDICATION',
});

test('what was dispatched, article by article', () => {
  assert.deepEqual(
    dispatchedTable([
      { medication: medication('Zinc'), quantity: 9, prescriptions: 2 },
    ]),
    {
      columns: ['Código', 'Artículo', 'Unidades entregadas', 'Recetas'],
      rows: [['ZINC', 'Zinc', 9, 2]],
    },
  );
});

const line = (over = {}) => ({
  id: 'l',
  number: 3,
  createdAt: '2026-03-02T15:30:00.000Z',
  type: 'WASTE',
  reason: 'DAMAGED',
  origin: 'Bodega de farmacia',
  destination: null,
  annulled: false,
  medication: medication('Zinc'),
  lotNumber: 'Z1',
  expirationDate: '2027-01-31',
  quantity: 2,
  ...over,
});

test('the movements by type, saying which were annulled', () => {
  const table = movementsTable([
    line(),
    line({
      id: 'm',
      type: 'INTERNAL_UNIT',
      reason: null,
      destination: 'Curaciones',
      annulled: true,
    }),
  ]);
  assert.deepEqual(table.columns, [
    'Tipo de movimiento',
    'N.º',
    'Fecha',
    'Motivo',
    'Origen',
    'Destino',
    'Código',
    'Artículo',
    'Lote',
    'Vencimiento',
    'Cantidad',
    'Estado',
  ]);
  assert.deepEqual(table.rows[0], [
    'Registrar Mermas',
    3,
    '02-03-2026 12:30',
    'Deterioro',
    'Bodega de farmacia',
    '',
    'ZINC',
    'Zinc',
    'Z1',
    '31-01-2027',
    2,
    'Vigente',
  ]);
  assert.equal(table.rows[1][0], 'Despacho a Unidad Interna');
  assert.equal(table.rows[1][3], '');
  assert.equal(table.rows[1][5], 'Curaciones');
  assert.equal(table.rows[1][11], 'Anulado');
});

test('the pending prescriptions, oldest first, one line per article owed', () => {
  const prescription = (number, items) => ({
    id: String(number),
    number,
    date: '2026-03-02T15:30:00.000Z',
    paperRegisteredAt: null,
    patient: {
      firstName: 'Ada',
      lastName: 'Lovelace',
      identificationType: 'RUN',
      rut: '30.000.000-0',
    },
    items,
  });
  const item = (name, quantity, deliveredQuantity) => ({
    id: name,
    quantity,
    deliveredQuantity,
    medication: medication(name),
  });
  const table = pendingTable([
    prescription(8, [item('Zinc', 30, 10), item('Yodo', 2, 2)]),
    prescription(7, [item('Gasa', 4, 0)]),
  ]);
  assert.deepEqual(table.columns, [
    'N.º receta',
    'Fecha',
    'Paciente',
    'Identificación',
    'Artículo',
    'Recetado',
    'Entregado',
    'Pendiente',
  ]);
  assert.deepEqual(table.rows, [
    [
      7,
      '02-03-2026 12:30',
      'Lovelace, Ada',
      'RUT 30.000.000-0',
      'Gasa',
      4,
      0,
      4,
    ],
    [
      8,
      '02-03-2026 12:30',
      'Lovelace, Ada',
      'RUT 30.000.000-0',
      'Zinc',
      30,
      10,
      20,
    ],
  ]);
});

test('consumption is what patients and internal units took, against what is left', () => {
  const table = consumptionTable(
    stock,
    [{ medication: medication('Zinc'), quantity: 9, prescriptions: 2 }],
    [
      line({ type: 'INTERNAL_UNIT', quantity: 4 }),
      line({
        type: 'INTERNAL_UNIT',
        quantity: 1,
        medication: medication('Yodo'),
      }),
      // An annulled movement consumed nothing.
      line({ type: 'INTERNAL_UNIT', quantity: 50, annulled: true }),
      // A supply consumed and then deactivated still shows.
      line({
        type: 'INTERNAL_UNIT',
        quantity: 3,
        medication: medication('Gasa'),
      }),
    ],
  );
  assert.deepEqual(table.columns, [
    'Código',
    'Artículo',
    'Entregado a pacientes',
    'Enviado a unidades internas',
    'Consumo',
    'Stock disponible',
  ]);
  assert.deepEqual(table.rows, [
    ['ASPIRINA', 'Aspirina', 0, 0, 0, 5],
    ['GASA', 'Gasa', 0, 3, 3, 0],
    ['SUERO', 'Suero', 0, 0, 0, 0],
    ['YODO', 'Yodo', 0, 1, 1, 10],
    ['ZINC', 'Zinc', 9, 4, 13, 7],
  ]);
});

test('a report is printed under its name, saying its filters', () => {
  const table = { columns: ['Código'], rows: [['ZINC']] };
  const period = { from: '2026-01-01', to: '2026-01-31' };
  assert.deepEqual(reportDocument('movements', period, 'WASTE', table), {
    title: 'Informe por tipos de movimiento',
    fields: [
      ['Desde', '01-01-2026'],
      ['Hasta', '31-01-2026'],
      ['Tipo de movimiento', 'Registrar Mermas'],
    ],
    ...table,
  });
  assert.deepEqual(
    reportDocument('critical', period, 'WASTE', table).fields,
    [],
  );
  assert.deepEqual(
    reportDocument('dispatched', period, 'WASTE', table).fields.length,
    2,
  );
});

test('the exported file is named after its report', () => {
  assert.equal(reportFileName('critical'), 'articulos-bajo-stock-critico');
  assert.equal(reportFileName('consumption'), 'consumo-v-s-stock-actual');
  assert.equal(reportFileName('movements'), 'informe-por-tipos-de-movimiento');
});

// GET /stock leaves out a deactivated article that has no units and none
// reserved, so what it consumed in the period is only in the other answers.
test('consumption lists a consumed article the stock no longer answers', () => {
  const { rows } = consumptionTable(
    [entry('Aspirina', 5)],
    [{ medication: medication('Dipirona'), quantity: 6, prescriptions: 1 }],
    [
      line({
        type: 'INTERNAL_UNIT',
        quantity: 10,
        medication: medication('Gasa'),
      }),
      line({
        type: 'INTERNAL_UNIT',
        quantity: 9,
        medication: medication('Venda'),
        annulled: true,
      }),
    ],
  );
  assert.deepEqual(rows, [
    ['ASPIRINA', 'Aspirina', 0, 0, 0, 5],
    ['DIPIRONA', 'Dipirona', 6, 0, 6, 0],
    ['GASA', 'Gasa', 0, 10, 10, 0],
  ]);
});

// A warehouse is judged by what it holds: a reservation is of an article, not
// of a warehouse, and expired units are never delivered.
test('one warehouse is judged by the unexpired units it holds', () => {
  const lot = (id, units, expired = false) => ({
    warehouse: { id },
    stock: units,
    expired,
  });
  const held = [
    {
      ...entry('Aspirina', 100),
      batches: [lot('a', 3), lot('b', 97), lot('a', 50, true)],
    },
    { ...entry('Zinc', 2), batches: [lot('b', 2)] },
    { ...entry('Gasa', 0, { isActive: false }), batches: [] },
  ];

  const inA = belowStockTable(held, 'critical', 'a');
  assert.equal(inA.columns[3], 'Stock en bodega');
  assert.deepEqual(
    inA.rows.map((row) => [row[1], row[3]]),
    [
      ['Aspirina', 3],
      ['Zinc', 0],
    ],
  );
  assert.deepEqual(
    belowStockTable(held, 'minimum', 'b').rows.map((row) => [row[1], row[3]]),
    [['Zinc', 2]],
  );
  assert.deepEqual(
    belowStockTable(held, 'critical').rows.map((row) => [row[1], row[3]]),
    [['Zinc', 2]],
  );
});

test('a report of one warehouse names it on paper', () => {
  const table = { columns: [], rows: [] };
  const period = { from: '2026-01-01', to: '2026-01-31' };
  assert.deepEqual(
    reportDocument('critical', period, '', table, 'Bodega central').fields,
    [['Bodega', 'Bodega central']],
  );
  assert.deepEqual(
    reportDocument('dispatched', period, '', table, 'Bodega central').fields
      .length,
    2,
  );
});
