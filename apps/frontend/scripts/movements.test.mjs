import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MOVEMENTS_PATH,
  MOVEMENT_TYPES,
  annulmentFailureMessage,
  annulmentPath,
  destinationOf,
  emptyMovementDraft,
  emptyMovementFilters,
  expiringLots,
  expiryText,
  ignoredDates,
  loweredQuantity,
  movementDestination,
  movementFailureMessage,
  movementInput,
  movementPath,
  movementsPath,
  offeredLots,
  reasonsOf,
  submissionOutcome,
  withType,
} from '../src/lib/movements.ts';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';

test('the types and their reasons are those of RAYEN', () => {
  assert.deepEqual(
    MOVEMENT_TYPES.map(([type, label]) => [type, label, destinationOf(type)]),
    [
      ['INTERNAL_UNIT', 'Despacho a Unidad Interna', 'receiver'],
      ['LOAN_RETURN', 'Devolución de Artículos Prestados', 'receiver'],
      ['LOAN', 'Préstamo de Artículos', 'receiver'],
      ['WASTE', 'Registrar Mermas', 'none'],
      ['TRANSFER', 'Traspaso por Almacenamiento', 'warehouse'],
      ['DONATION', 'Traspaso por Donación', 'receiver'],
    ],
  );
  const reasons = (type) => reasonsOf(type).map(([key, label]) => [key, label]);
  assert.deepEqual(reasons('INTERNAL_UNIT'), [
    ['EXCHANGE', 'Canje'],
    ['DEMONSTRATION', 'Demostraciones'],
    ['REGULAR', 'Despacho normal'],
    ['OTHER', 'Otro'],
    ['SWAP', 'Permuta'],
  ]);
  assert.deepEqual(reasons('WASTE'), [
    ['EXPIRED', 'Vencimiento'],
    ['DAMAGED', 'Deterioro'],
    ['LOST', 'Pérdida'],
    ['STOCK_ADJUSTMENT', 'Ajuste de inventario'],
    ['OTHER', 'Otro'],
  ]);
  for (const type of ['LOAN_RETURN', 'LOAN', 'TRANSFER', 'DONATION'])
    assert.deepEqual(reasonsOf(type), [], type);
});

test('the list asks for the page and only the filters that are set', () => {
  const filters = emptyMovementFilters();
  assert.equal(movementsPath(filters, 1), `${MOVEMENTS_PATH}?page=1`);
  assert.equal(
    movementsPath(
      {
        type: 'WASTE',
        originWarehouseId: 'a',
        destinationWarehouseId: 'b',
        medicationId: 'c',
        from: '2026-01-02',
        to: '2026-03-04',
      },
      3,
    ),
    `${MOVEMENTS_PATH}?page=3&type=WASTE&originWarehouseId=a&destinationWarehouseId=b&medicationId=c&from=2026-01-02&to=2026-03-04`,
  );
  // A date being typed passes through years the API refuses.
  for (const from of ['0002-01-01', '0202-01-01', '3000-01-01', 'x'])
    assert.equal(
      movementsPath({ ...filters, from }, 1),
      `${MOVEMENTS_PATH}?page=1`,
      from,
    );
  assert.equal(movementPath('a/b'), `${MOVEMENTS_PATH}/a%2Fb`);
  assert.equal(annulmentPath('a/b'), `${MOVEMENTS_PATH}/a%2Fb/annulment`);
});

const warehouse = (id, over = {}) => ({
  id,
  code: id.toUpperCase(),
  name: `Bodega ${id}`,
  isActive: true,
  storageOnly: false,
  ...over,
});
const lot = (id, warehouseId, over = {}) => ({
  id,
  warehouse: warehouse(warehouseId),
  lotNumber: id.toUpperCase(),
  expirationDate: '2099-01-01',
  stock: 10,
  expired: false,
  dispensable: true,
  ...over,
});
const entry = (name, batches) => ({
  article: { id: name, code: name.toUpperCase(), name },
  batches,
});
const stock = [
  entry('Zinc', [lot('z1', 'w1')]),
  entry('Alcohol', [
    lot('a2', 'w1', { expirationDate: '2027-05-01' }),
    lot('a1', 'w1', { expirationDate: '2026-12-01', expired: true }),
    lot('a3', 'w2'),
  ]),
];

test('the lots of the origin warehouse are offered by article and expiry', () => {
  const ids = (type, warehouseId = 'w1') =>
    offeredLots(stock, warehouseId, type).map(({ batchId }) => batchId);
  assert.deepEqual(ids('WASTE'), ['a1', 'a2', 'z1']);
  assert.deepEqual(ids('TRANSFER'), ['a1', 'a2', 'z1']);
  // An expired lot is never delivered, lent or donated.
  for (const type of ['INTERNAL_UNIT', 'LOAN', 'LOAN_RETURN', 'DONATION'])
    assert.deepEqual(ids(type), ['a2', 'z1'], type);
  assert.deepEqual(ids('WASTE', 'w2'), ['a3']);
  assert.deepEqual(ids('WASTE', ''), []);
  assert.deepEqual(offeredLots(stock, 'w1', 'WASTE')[0], {
    batchId: 'a1',
    article: 'Alcohol',
    lotNumber: 'A1',
    expirationDate: '2026-12-01',
    stock: 10,
    expired: true,
  });
});

test('a quantity above what the lot has is lowered to it', () => {
  assert.equal(loweredQuantity('15', 10), '10');
  assert.equal(loweredQuantity('10', 10), '10');
  assert.equal(loweredQuantity('3', 10), '3');
  // One movement takes at most a million of a lot.
  assert.equal(loweredQuantity('2000000', 3_000_000), '1000000');
  for (const text of ['', ' ', 'x', '1.5', '-1'])
    assert.equal(loweredQuantity(text, 10), text);
  assert.equal(loweredQuantity('15', undefined), '15');
});

const offered = offeredLots(stock, 'w1', 'WASTE');
const draft = (over = {}) => ({
  ...emptyMovementDraft(),
  type: 'WASTE',
  reason: 'DAMAGED',
  originWarehouseId: 'w1',
  lines: [{ batchId: 'a2', quantity: ' 3 ' }],
  ...over,
});

test('a movement is sent with only what its type takes', () => {
  assert.deepEqual(movementInput(draft({ note: '  ' }), offered), {
    ok: true,
    input: {
      type: 'WASTE',
      originWarehouseId: 'w1',
      reason: 'DAMAGED',
      lines: [{ batchId: 'a2', quantity: 3 }],
    },
  });
  // What is left over from another type is not sent.
  const leftovers = {
    destinationWarehouseId: 'w2',
    destinationName: ' Curaciones ',
    note: ' Nota ',
  };
  assert.deepEqual(
    movementInput(
      draft({ type: 'TRANSFER', reason: 'DAMAGED', ...leftovers }),
      offered,
    ).input,
    {
      type: 'TRANSFER',
      originWarehouseId: 'w1',
      destinationWarehouseId: 'w2',
      note: 'Nota',
      lines: [{ batchId: 'a2', quantity: 3 }],
    },
  );
  assert.deepEqual(
    movementInput(draft({ type: 'LOAN', ...leftovers }), offered).input,
    {
      type: 'LOAN',
      originWarehouseId: 'w1',
      destinationName: 'Curaciones',
      note: 'Nota',
      lines: [{ batchId: 'a2', quantity: 3 }],
    },
  );
});

test('a movement says the first thing to correct', () => {
  const error = (over) => movementInput(draft(over), offered).error;
  assert.equal(error({ originWarehouseId: '' }), 'Elige la bodega de origen.');
  assert.equal(error({ reason: '' }), 'Elige el motivo.');
  assert.equal(error({ reason: 'REGULAR' }), 'Elige el motivo.');
  for (const destinationWarehouseId of ['', 'w1'])
    assert.equal(
      error({ type: 'TRANSFER', destinationWarehouseId }),
      'Elige la bodega de destino.',
    );
  assert.equal(
    error({ type: 'DONATION', destinationName: ' ' }),
    'Escribe quién recibe.',
  );
  assert.equal(
    error({ type: 'DONATION', destinationName: 'x'.repeat(121) }),
    'El destinatario admite hasta 120 caracteres.',
  );
  assert.equal(
    error({ note: 'x'.repeat(501) }),
    'La observación admite hasta 500 caracteres.',
  );
  assert.equal(error({ lines: [] }), 'Agrega al menos un lote.');
  assert.equal(
    error({ lines: Array(51).fill({ batchId: 'a2', quantity: '1' }) }),
    'Un movimiento admite hasta 50 lotes.',
  );
  for (const batchId of ['', 'a3', 'nope'])
    assert.equal(
      error({ lines: [{ batchId, quantity: '1' }] }),
      'Lote 1: elige un lote.',
      batchId,
    );
  assert.equal(
    error({
      lines: [
        { batchId: 'a2', quantity: '1' },
        { batchId: 'a2', quantity: '2' },
      ],
    }),
    'Lote 2: ese lote ya está en el movimiento.',
  );
  for (const quantity of ['', '0', '1.5', '11', 'x'])
    assert.equal(
      error({ lines: [{ batchId: 'a2', quantity }] }),
      'Lote 1: la cantidad es un número entero de 1 a 10.',
      quantity,
    );
});

test('changing the type drops the reason and destination of the other one', () => {
  const before = draft({
    destinationWarehouseId: 'w2',
    destinationName: 'Curaciones',
    note: 'Nota',
  });
  assert.deepEqual(withType(before, 'LOAN'), {
    ...before,
    type: 'LOAN',
    reason: '',
    destinationWarehouseId: '',
    destinationName: '',
  });
});

test('lots that expire together are listed from the lowest strength', () => {
  const day = { expirationDate: '2026-12-24' };
  const strengths = ['0,5 mg', '0,25 mg'].map((strength, index) => ({
    ...entry('Zinc', [lot(`s${index}`, 'w1', day)]),
    article: { name: 'Zinc', strength, code: `Z${index}` },
  }));
  assert.deepEqual(
    expiringLots(strengths, '2026-12-24').map(({ article }) => article),
    ['Zinc 0,25 mg', 'Zinc 0,5 mg'],
  );
});

test('expired lots and those of the next 90 days are listed, the oldest first', () => {
  const dated = [
    entry('Zinc', [lot('today', 'w1', { expirationDate: '2026-12-24' })]),
    entry('Alcohol', [
      lot('late', 'w1', { expirationDate: '2027-03-25' }),
      lot('edge', 'w2', { expirationDate: '2027-03-24', stock: 4 }),
      lot('old', 'w1', { expirationDate: '2026-12-01' }),
      lot('bad', 'w1', { expirationDate: 'pronto' }),
    ]),
  ];
  const listed = expiringLots(dated, '2026-12-24');
  assert.deepEqual(
    listed.map(({ batchId, days }) => [batchId, days]),
    [
      ['old', -23],
      ['today', 0],
      ['edge', 90],
    ],
  );
  assert.deepEqual(listed[2], {
    batchId: 'edge',
    warehouse: 'Bodega w2',
    article: 'Alcohol',
    lotNumber: 'EDGE',
    expirationDate: '2027-03-24',
    stock: 4,
    days: 90,
  });
  assert.deepEqual([-23, -1, 0, 1, 90].map(expiryText), [
    'Caducó hace 23 días',
    'Caducó hace 1 día',
    'Vence hoy',
    'Vence en 1 día',
    'Vence en 90 días',
  ]);
});

test('a movement goes to a warehouse, to someone or nowhere', () => {
  assert.equal(movementDestination({ destination: { name: 'Sur' } }), 'Sur');
  assert.equal(
    movementDestination({ destination: null, destinationName: 'Curaciones' }),
    'Curaciones',
  );
  assert.equal(
    movementDestination({ destination: null, destinationName: null }),
    '—',
  );
});

test('a refused movement and annulment say why', () => {
  const refused = (code, status = 409) =>
    new ApiError({ statusCode: status, code, message: 'x' });
  assert.equal(
    movementFailureMessage(refused('MOVEMENT_STOCK_SHORT')),
    'Un lote tiene menos unidades que las pedidas. Revisa el stock.',
  );
  assert.equal(
    movementFailureMessage(refused('MOVEMENT_STOCK_RESERVED')),
    'No se puede: recetas emitidas tienen reservadas esas unidades.',
  );
  assert.equal(
    movementFailureMessage(refused('MOVEMENT_STOCK_LIMIT')),
    'Un lote superaría el máximo de unidades.',
  );
  assert.equal(
    movementFailureMessage(refused('MOVEMENT_EVENT_MISMATCH')),
    'Ya se registró otro movimiento con este envío. Revisa la lista.',
  );
  assert.equal(
    movementFailureMessage(refused('VALIDATION_FAILED', 400)),
    'Revisa los datos: la bodega de destino debe seguir activa y los lotes estar en el origen.',
  );
  assert.match(
    movementFailureMessage(new SubmissionUnconfirmedError()),
    /no se moverá dos veces/,
  );
  assert.equal(
    movementFailureMessage(new Error('x')),
    'No se pudo registrar el movimiento. Inténtalo de nuevo.',
  );

  assert.equal(
    annulmentFailureMessage(refused('MOVEMENT_ALREADY_ANNULLED')),
    'Este movimiento ya fue anulado.',
  );
  assert.equal(
    annulmentFailureMessage(refused('MOVEMENT_STOCK_SHORT')),
    'No se puede: el destino ya no tiene las unidades que habría que devolver.',
  );
  assert.equal(
    annulmentFailureMessage(refused('MOVEMENT_STOCK_RESERVED')),
    'No se puede: recetas emitidas tienen reservadas esas unidades.',
  );
  assert.equal(
    annulmentFailureMessage(refused('MOVEMENT_STOCK_LIMIT')),
    'Un lote superaría el máximo de unidades.',
  );
  assert.equal(
    annulmentFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si quedó anulado. Revisa el movimiento antes de intentarlo de nuevo.',
  );
  assert.equal(
    annulmentFailureMessage(new Error('x')),
    'No se pudo anular el movimiento. Inténtalo de nuevo.',
  );
});

test('only a refusal of the data says the movement was not recorded', () => {
  const answered = (status) =>
    new ApiError({ statusCode: status, code: 'X', message: 'x' });
  for (const status of [400, 409])
    assert.equal(submissionOutcome(answered(status)), 'refused', `${status}`);
  assert.equal(
    submissionOutcome(new SubmissionUnconfirmedError()),
    'unconfirmed',
  );
  for (const status of [500, 503])
    assert.equal(submissionOutcome(answered(status)), 'unconfirmed');
  // Neither says whether an earlier send was recorded.
  for (const error of [
    answered(401),
    answered(403),
    answered(429),
    new Error(),
  ])
    assert.equal(submissionOutcome(error), 'unchanged');
});

test('a date the search does not take is named, not silently dropped', () => {
  const ignored = (over) =>
    ignoredDates({ ...emptyMovementFilters(), ...over });
  assert.deepEqual(ignored({}), []);
  assert.deepEqual(ignored({ from: '2026-01-02', to: '2999-12-31' }), []);
  assert.deepEqual(ignored({ from: '0020-01-01' }), ['Desde']);
  assert.deepEqual(ignored({ from: '3000-01-01', to: '0202-01-01' }), [
    'Desde',
    'Hasta',
  ]);
});
