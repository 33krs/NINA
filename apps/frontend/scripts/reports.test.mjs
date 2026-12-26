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
  GES_PATH,
  ageDiagnosisPath,
  ageDiagnosisTable,
  gesTable,
  hasPeriod,
  monitoredPath,
  monitoredTable,
  sentinelPath,
  sentinelTable,
  balancePath,
  balanceTable,
  defaultMonth,
  hourlyPath,
  hourlyTable,
  isStockReport,
  monthEndTable,
  monthPeriod,
  monthProblem,
  paperPath,
  paperTable,
  valuedPath,
  valuedTable,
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
      'Movimiento y saldo de artículos',
      'Stock a final de mes',
      'Consolidado de recetas valorizadas',
      'Recetas despachadas por horario',
      'Informe de recetas ingresadas administrativamente',
      'Informe GES pacientes crónicos',
      'Monitoreo de medicamentos centinela',
      'Pacientes que retiran centinelas y controlados',
      'Recetas por grupo etario y diagnóstico',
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

test('the month-end report is of a month up to the current one', () => {
  // 02:00 UTC of the 1st is still the last day of May in Chile.
  assert.equal(defaultMonth(new Date('2026-06-01T02:00:00Z')), '2026-05');
  assert.deepEqual(monthPeriod('2028-02'), {
    from: '2028-02-01',
    to: '2028-02-29',
  });
  const now = new Date('2026-05-15T12:00:00Z');
  assert.equal(monthProblem('2026-05', now), '');
  assert.match(monthProblem('', now), /Elige el mes/);
  assert.match(monthProblem('2026-13', now), /Elige el mes/);
  assert.match(monthProblem('2026-06', now), /aún no llega/);
});

test('the balances can be of one warehouse', () => {
  const period = { from: '2026-01-01', to: '2026-01-31' };
  assert.equal(
    balancePath(period, ''),
    '/reports/balance?from=2026-01-01&to=2026-01-31',
  );
  assert.equal(
    balancePath(period, 'a'),
    '/reports/balance?from=2026-01-01&to=2026-01-31&warehouseId=a',
  );
  assert.equal(
    valuedPath(period),
    '/reports/valued?from=2026-01-01&to=2026-01-31',
  );
  assert.equal(
    hourlyPath(period),
    '/reports/hourly?from=2026-01-01&to=2026-01-31',
  );
  assert.equal(
    paperPath(period),
    '/reports/paper?from=2026-01-01&to=2026-01-31',
  );
  assert.ok(isStockReport('balance'));
  assert.ok(isStockReport('month-end'));
  assert.ok(!isStockReport('valued'));
});

test('a balance says both ends, and the month end only the last one', () => {
  const rows = [
    {
      medication: medication('Zinc'),
      opening: 18,
      entries: 10,
      exits: 6,
      closing: 22,
    },
  ];
  assert.deepEqual(balanceTable(rows).columns, [
    'Código',
    'Artículo',
    'Saldo inicial',
    'Entradas',
    'Salidas',
    'Saldo final',
  ]);
  assert.deepEqual(balanceTable(rows).rows, [
    [medication('Zinc').code, 'Zinc', 18, 10, 6, 22],
  ]);
  assert.deepEqual(monthEndTable(rows), {
    columns: ['Código', 'Artículo', 'Saldo'],
    rows: [[medication('Zinc').code, 'Zinc', 22]],
  });
});

const patient = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  identificationType: 'RUN',
  rut: '30.000.000-0',
};

test('valued prescriptions add up, and what has no price is not $0', () => {
  const table = valuedTable([
    { number: 1, patient, units: 9, value: 700, unpricedUnits: 5 },
    { number: 2, patient, units: 5, value: null, unpricedUnits: 5 },
  ]);
  assert.deepEqual(table.columns, [
    'N.º receta',
    'Paciente',
    'Identificación',
    'Unidades',
    'Valor ($)',
    'Unidades sin precio',
  ]);
  assert.deepEqual(table.rows, [
    [1, 'Lovelace, Ada', 'RUT 30.000.000-0', 9, 700, 5],
    [2, 'Lovelace, Ada', 'RUT 30.000.000-0', 5, '', 5],
    ['Total', '', '', 14, 700, 10],
  ]);
  assert.deepEqual(
    valuedTable([
      { number: 2, patient, units: 5, value: null, unpricedUnits: 5 },
    ]).rows.at(-1),
    ['Total', '', '', 5, '', 5],
  );
  assert.deepEqual(valuedTable([]).rows, []);
});

test('dispatches by hour name each hour', () => {
  assert.deepEqual(
    hourlyTable([{ hour: 8, dispensings: 3, prescriptions: 2, units: 6 }]),
    {
      columns: ['Horario', 'Despachos', 'Recetas', 'Unidades'],
      rows: [['08:00 a 08:59', 3, 2, 6]],
    },
  );
});

test('the prescriptions typed from paper say who typed them and from where', () => {
  const typed = {
    id: 'a',
    number: 7,
    date: '2026-01-02T03:00:00.000Z',
    paperRegisteredAt: '2026-01-10T12:00:00.000Z',
    patient,
    type: 'CHRONIC',
    origin: 'Hospital base',
    encounterDate: null,
    diagnosis: { code: 'E11.9', name: 'Diabetes' },
    recordedBy: 'paula',
    state: 'TO_DISPATCH',
  };
  const table = paperTable([
    typed,
    {
      ...typed,
      id: 'b',
      number: 8,
      type: null,
      origin: null,
      encounterDate: '2026-01-03T15:00:00.000Z',
      recordedBy: null,
      state: 'CANCELLED',
    },
  ]);
  assert.deepEqual(table.columns, [
    'N.º',
    'Fecha de receta',
    'Fecha de ingreso',
    'Paciente',
    'Identificación',
    'Tipo',
    'Origen',
    'Diagnóstico',
    'Ingresada por',
    'Estado',
  ]);
  assert.equal(table.rows[0][0], 7);
  assert.equal(table.rows[0][1], '02-01-2026');
  assert.match(table.rows[0][2], /^10-01-2026/);
  assert.deepEqual(table.rows[0].slice(3), [
    'Lovelace, Ada',
    'RUT 30.000.000-0',
    'Crónico',
    'Hospital base',
    'E11.9 · Diabetes',
    'paula',
    'Por despachar',
  ]);
  assert.deepEqual(table.rows[1].slice(5), [
    '',
    'Atención del 03-01-2026',
    'E11.9 · Diabetes',
    '',
    'Anulada',
  ]);
});

test('on paper the month-end report names its month', () => {
  const table = { columns: [], rows: [] };
  assert.deepEqual(
    reportDocument(
      'month-end',
      monthPeriod('2026-05'),
      '',
      table,
      'Bodega central',
    ).fields,
    [
      ['Bodega', 'Bodega central'],
      ['Mes', '05-2026'],
    ],
  );
});

test('the patient reports are of a period, except the chronic one', () => {
  const period = { from: '2026-01-01', to: '2026-01-31' };
  assert.equal(GES_PATH, '/reports/ges');
  assert.equal(
    sentinelPath(period),
    '/reports/sentinel?from=2026-01-01&to=2026-01-31',
  );
  assert.equal(
    monitoredPath(period),
    '/reports/monitored-patients?from=2026-01-01&to=2026-01-31',
  );
  assert.equal(
    ageDiagnosisPath(period),
    '/reports/age-diagnosis?from=2026-01-01&to=2026-01-31',
  );
  assert.ok(!hasPeriod('ges'));
  for (const report of ['sentinel', 'monitored', 'age-diagnosis']) {
    assert.ok(hasPeriod(report));
    assert.ok(!isStockReport(report));
  }
});

test('the chronic GES patients, with the last time they took something', () => {
  const row = {
    patient,
    age: 44,
    code: 'E11.9',
    gesProblem: 'Diabetes mellitus tipo 2',
    startedOn: '2020-03-01',
    // 22:00 of the 10th in Chile, already the 11th in UTC.
    lastDispensedAt: '2026-05-11T02:00:00.000Z',
  };
  const table = gesTable([row, { ...row, lastDispensedAt: null }]);
  assert.deepEqual(table.columns, [
    'Paciente',
    'Identificación',
    'Edad',
    'Problema GES',
    'Desde',
    'Último retiro',
  ]);
  assert.deepEqual(table.rows[0], [
    'Lovelace, Ada',
    'RUT 30.000.000-0',
    44,
    'Diabetes mellitus tipo 2',
    '01-03-2020',
    '10-05-2026',
  ]);
  assert.equal(table.rows[1][5], '');
});

test('each delivery of a sentinel medication, with who took it and why', () => {
  const row = {
    dispensedAt: '2026-05-10T12:00:00.000Z',
    patient,
    age: 29,
    medication: 'Isotretinoína',
    units: 5,
    prescriptionNumber: 12,
    diagnosis: { code: 'E11.9', name: 'Diabetes' },
  };
  const table = sentinelTable([row, { ...row, diagnosis: null }]);
  assert.deepEqual(table.columns, [
    'Fecha de entrega',
    'Paciente',
    'Identificación',
    'Edad',
    'Medicamento',
    'Unidades',
    'N.º receta',
    'Diagnóstico',
  ]);
  assert.match(table.rows[0][0], /^10-05-2026/);
  assert.deepEqual(table.rows[0].slice(1), [
    'Lovelace, Ada',
    'RUT 30.000.000-0',
    29,
    'Isotretinoína',
    5,
    12,
    'E11.9 · Diabetes',
  ]);
  assert.equal(table.rows[1][7], '');
});

test('what each patient took, saying which mark the medication has', () => {
  const row = (sentinel, controlled) => ({
    patient,
    medication: { ...medication('Zinc'), sentinel, controlled },
    retrievals: 2,
    units: 6,
    lastDispensedAt: '2026-05-10T12:00:00.000Z',
  });
  const table = monitoredTable([
    row(true, false),
    row(false, true),
    row(true, true),
  ]);
  assert.deepEqual(table.columns, [
    'Paciente',
    'Identificación',
    'Medicamento',
    'Marca',
    'Retiros',
    'Unidades',
    'Último retiro',
  ]);
  assert.deepEqual(
    table.rows.map((cells) => cells[3]),
    ['Centinela', 'Controlado', 'Centinela y controlado'],
  );
  assert.deepEqual(table.rows[0].slice(4), [2, 6, '10-05-2026']);
});

test('prescriptions by age group and diagnosis, the unnamed ones said so', () => {
  const table = ageDiagnosisTable([
    {
      fromAge: 0,
      toAge: 9,
      diagnosis: { code: 'J00', name: 'Resfriado' },
      prescriptions: 3,
      patients: 2,
    },
    {
      fromAge: 65,
      toAge: null,
      diagnosis: null,
      prescriptions: 1,
      patients: 1,
    },
  ]);
  assert.deepEqual(table, {
    columns: ['Grupo etario', 'Diagnóstico', 'Recetas', 'Pacientes'],
    rows: [
      ['0 a 9 años', 'J00 · Resfriado', 3, 2],
      ['65 años o más', 'Sin diagnóstico', 1, 1],
    ],
  });
});
