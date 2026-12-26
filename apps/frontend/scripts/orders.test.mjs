import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ORDER_ANNULMENT_REASONS,
  ORDER_PRIORITIES,
  ORDER_REASONS,
  ORDER_STATUSES,
  addProposed,
  canSupplyOrders,
  dispatchDraft,
  dispatchInput,
  draftOf,
  isShortDispatch,
  orderDispatchPath,
  orderReceptionPath,
  orderRejectionPath,
  receiptInput,
  rejectionInput,
  emptyOrderDraft,
  emptyOrderFilters,
  orderAnnulmentPath,
  orderFailureMessage,
  orderInput,
  orderPath,
  orderSubmissionPath,
  ordersPath,
  proposedLines,
  withArticleKind,
} from '../src/lib/orders.ts';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';

const entry = (id, available, over = {}) => ({
  article: {
    id,
    code: id.toUpperCase(),
    name: id,
    kind: 'MEDICATION',
    isActive: true,
    minimumStock: 10,
    criticalStock: 2,
    ...over,
  },
  total: available,
  eligible: available,
  reserved: 0,
  available,
  batches: [],
});

test('an order is proposed for what is under its minimum, by the difference', () => {
  const stock = [
    entry('short', 3),
    entry('none', 0, { criticalStock: null }),
    entry('at-minimum', 10),
    entry('above', 11),
    entry('no-minimum', 0, { minimumStock: null }),
    entry('discontinued', 0, { isActive: false }),
    entry('gauze', 1, { kind: 'SUPPLY', minimumStock: 5 }),
  ];
  assert.deepEqual(proposedLines(stock, 'MEDICATION'), [
    {
      medicationId: 'short',
      name: 'short',
      minimumStock: 10,
      criticalStock: 2,
      available: 3,
      need: 7,
    },
    {
      medicationId: 'none',
      name: 'none',
      minimumStock: 10,
      criticalStock: null,
      available: 0,
      need: 10,
    },
  ]);
  assert.deepEqual(
    proposedLines(stock, 'SUPPLY').map(({ medicationId, need }) => [
      medicationId,
      need,
    ]),
    [['gauze', 4]],
  );
});

test('a proposal never asks for more than a line takes', () => {
  const [line] = proposedLines(
    [entry('huge', 0, { minimumStock: 5_000_000 })],
    'MEDICATION',
  );
  assert.equal(line.need, 1_000_000);
});

test('adding proposed lines replaces an article already asked for', () => {
  const lines = [
    { medicationId: 'a', quantity: '1' },
    { medicationId: '', quantity: '' },
  ];
  assert.deepEqual(
    addProposed(lines, [
      { medicationId: 'a', quantity: '7' },
      { medicationId: 'b', quantity: '2' },
    ]),
    [
      { medicationId: 'a', quantity: '7' },
      { medicationId: 'b', quantity: '2' },
    ],
  );
});

test('a new draft is a normal order of medications with one empty line', () => {
  assert.deepEqual(emptyOrderDraft(), {
    reason: 'MONTHLY',
    warehouseId: '',
    articleKind: 'MEDICATION',
    priority: 'NORMAL',
    note: '',
    lines: [{ medicationId: '', quantity: '' }],
  });
});

test('another article type starts the lines again', () => {
  const draft = {
    ...emptyOrderDraft(),
    note: 'x',
    lines: [{ medicationId: 'a', quantity: '1' }],
  };
  assert.deepEqual(withArticleKind(draft, 'SUPPLY'), {
    ...draft,
    articleKind: 'SUPPLY',
    lines: [{ medicationId: '', quantity: '' }],
  });
  assert.equal(withArticleKind(draft, 'MEDICATION'), draft);
});

test('an order is edited from what it holds', () => {
  assert.deepEqual(
    draftOf({
      reason: 'OTHER',
      warehouse: { id: 'w' },
      articleKind: 'SUPPLY',
      priority: 'URGENT',
      note: null,
      lines: [{ medication: { id: 'a' }, quantity: 4 }],
    }),
    {
      reason: 'OTHER',
      warehouseId: 'w',
      articleKind: 'SUPPLY',
      priority: 'URGENT',
      note: '',
      lines: [{ medicationId: 'a', quantity: '4' }],
    },
  );
});

const valid = (over = {}) => ({
  ...emptyOrderDraft(),
  warehouseId: 'w',
  lines: [{ medicationId: 'a', quantity: ' 5 ' }],
  ...over,
});

test('the order to send, without an empty note', () => {
  assert.deepEqual(orderInput(valid({ note: '  ' })), {
    ok: true,
    input: {
      reason: 'MONTHLY',
      warehouseId: 'w',
      articleKind: 'MEDICATION',
      priority: 'NORMAL',
      lines: [{ medicationId: 'a', quantity: 5 }],
    },
  });
  assert.equal(orderInput(valid({ note: ' y ' })).input.note, 'y');
});

test('the first thing to correct in an order', () => {
  const line = (quantity, medicationId = 'a') => ({ medicationId, quantity });
  const many = Array.from({ length: 201 }, (_, index) =>
    line('1', `a${index}`),
  );
  const quantity =
    'Artículo 1: la cantidad es un número entero de 1 a 1000000.';
  for (const [over, error] of [
    [{ warehouseId: '' }, 'Elige la bodega.'],
    [{ note: 'x'.repeat(501) }, 'La observación admite hasta 500 caracteres.'],
    [{ lines: [] }, 'Agrega al menos un artículo.'],
    [{ lines: many }, 'Un pedido admite hasta 200 artículos.'],
    [{ lines: [line('1', '')] }, 'Artículo 1: elige un artículo.'],
    [
      { lines: [line('1'), line('2')] },
      'Artículo 2: ese artículo ya está en el pedido.',
    ],
    [{ lines: [line('')] }, quantity],
    [{ lines: [line('0')] }, quantity],
    [{ lines: [line('1.5')] }, quantity],
    [{ lines: [line('1000001')] }, quantity],
  ])
    assert.deepEqual(orderInput(valid(over)), { ok: false, error });
});

test('the choices are those of RAYEN', () => {
  assert.deepEqual(ORDER_REASONS, [
    ['MONTHLY', 'Pedido mensual'],
    ['OVER_CONSUMPTION', 'Sobre consumo'],
    ['OTHER', 'Otro'],
  ]);
  assert.deepEqual(ORDER_PRIORITIES, [
    ['NORMAL', 'Normal'],
    ['URGENT', 'Urgente'],
  ]);
  assert.deepEqual(
    ORDER_STATUSES.map(([value]) => value),
    [
      'NEW',
      'AWAITING_DISPATCH',
      'DISPATCHED',
      'PARTIALLY_DISPATCHED',
      'REJECTED',
      'RECEIVED',
      'ANNULLED',
    ],
  );
  assert.deepEqual(
    ORDER_ANNULMENT_REASONS.map(([, label]) => label),
    [
      'Cancelado bajo criterio de funcionario',
      'Ministerio de Salud ha retirado un medicamento',
      'Artículo de pedido se ha modificado por uno nuevo',
      'Factor de conversión del artículo ha cambiado',
      'Anulado por error de digitación',
      'Anulado por cierre de pedido',
      'Otros',
    ],
  );
});

test('the paths of an order and of its search', () => {
  assert.equal(orderPath('a/b'), '/orders/a%2Fb');
  assert.equal(orderSubmissionPath('x'), '/orders/x/submission');
  assert.equal(orderAnnulmentPath('x'), '/orders/x/annulment');
  assert.equal(ordersPath(emptyOrderFilters(), 1), '/orders?page=1');
  assert.equal(
    ordersPath(
      { status: 'NEW', reason: 'OTHER', from: '2026-12-01', to: '0202-01-01' },
      2,
    ),
    '/orders?page=2&status=NEW&reason=OTHER&from=2026-12-01',
  );
});

test('what a failed change of an order says', () => {
  const api = (statusCode, code) =>
    new ApiError({ statusCode, code, message: 'x' });
  for (const [error, message] of [
    [
      api(409, 'ORDER_CHANGED'),
      'El pedido cambió desde que lo abriste. Ciérralo y revisa cómo quedó.',
    ],
    [
      api(409, 'ORDER_NOT_EDITABLE'),
      'El estado del pedido ya no permite este cambio.',
    ],
    [
      api(409, 'ORDER_EVENT_MISMATCH'),
      'Ya se guardó otro pedido con este envío. Revisa la lista.',
    ],
    [
      api(400, 'VALIDATION_FAILED'),
      'Revisa los datos: la bodega y los artículos deben seguir activos.',
    ],
    [
      new SubmissionUnconfirmedError(),
      'No se pudo confirmar si el cambio quedó guardado. Inténtalo de nuevo sin salir de esta vista: no se repetirá.',
    ],
    [
      api(503, 'X'),
      'No se pudo confirmar si el cambio quedó guardado. Inténtalo de nuevo sin salir de esta vista: no se repetirá.',
    ],
    [new Error('x'), 'No se pudo guardar el pedido. Inténtalo de nuevo.'],
  ])
    assert.equal(orderFailureMessage(error), message);
});

const ASKED = [
  { medication: { id: 'a', name: 'Amoxicilina' }, quantity: 5 },
  { medication: { id: 'b', name: 'Zinc' }, quantity: 8 },
];
const row = (over = {}) => ({
  medicationId: 'a',
  lotNumber: 'L1',
  expirationDate: '2030-01-31',
  quantity: '5',
  unitPrice: '120',
  ...over,
});
const name = (id) =>
  ASKED.find((line) => line.medication.id === id).medication.name;

test('a dispatch starts with one lot per article, for what was asked', () => {
  assert.deepEqual(dispatchDraft(ASKED), [
    row({ lotNumber: '', expirationDate: '', quantity: '5', unitPrice: '' }),
    row({
      medicationId: 'b',
      lotNumber: '',
      expirationDate: '',
      quantity: '8',
      unitPrice: '',
    }),
  ]);
});

test('the lots to dispatch, with numbers and trimmed text', () => {
  const result = dispatchInput(
    [row({ lotNumber: ' L1 ', unitPrice: '0' }), row({ lotNumber: 'L2' })],
    name,
    '2026-12-26',
  );
  assert.deepEqual(result, {
    ok: true,
    lines: [
      {
        medicationId: 'a',
        lotNumber: 'L1',
        expirationDate: '2030-01-31',
        quantity: 5,
        unitPrice: 0,
      },
      {
        medicationId: 'a',
        lotNumber: 'L2',
        expirationDate: '2030-01-31',
        quantity: 5,
        unitPrice: 120,
      },
    ],
  });
});

test('the first thing to correct in a dispatch', () => {
  const error = (rows) => dispatchInput(rows, name, '2026-12-26').error;
  assert.equal(error([]), 'Agrega al menos un lote, o rechaza la solicitud.');
  assert.equal(
    error([row({ lotNumber: ' ' })]),
    'Amoxicilina: escribe el lote.',
  );
  assert.equal(
    error([row({ medicationId: 'b', expirationDate: '' })]),
    'Zinc: escribe la fecha de vencimiento.',
  );
  assert.equal(
    error([row({ expirationDate: '2026-12-25' })]),
    'Amoxicilina: el lote ya está vencido.',
  );
  assert.match(error([row({ quantity: '0' })]), /^Amoxicilina: la cantidad/);
  assert.match(
    error([row({ unitPrice: '' })]),
    /^Amoxicilina: el precio unitario/,
  );
  assert.equal(
    error([row(), row()]),
    'Amoxicilina: ese artículo ya está con el mismo lote y vencimiento.',
  );
  assert.equal(
    error(Array.from({ length: 401 }, (_, at) => row({ lotNumber: `L${at}` }))),
    'Un despacho admite hasta 400 lotes.',
  );
});

test('a dispatch is partial when an article gets fewer units than asked', () => {
  const lot = (medicationId, quantity) => ({ medicationId, quantity });
  assert.equal(
    isShortDispatch(ASKED, [lot('a', 3), lot('a', 2), lot('b', 8)]),
    false,
  );
  assert.equal(isShortDispatch(ASKED, [lot('a', 5), lot('b', 7)]), true);
  assert.equal(isShortDispatch(ASKED, [lot('a', 50)]), true);
});

test('the reason of a rejection', () => {
  assert.deepEqual(rejectionInput('  Sin stock  '), {
    ok: true,
    reason: 'Sin stock',
  });
  assert.equal(rejectionInput(' ').error, 'Escribe el motivo del rechazo.');
  assert.equal(
    rejectionInput('x'.repeat(501)).error,
    'El motivo admite hasta 500 caracteres.',
  );
});

test('the document that comes with what is received', () => {
  const draft = {
    documentType: 'DISPATCH_GUIDE',
    documentNumber: ' G-1 ',
    reason: 'PURCHASE',
  };
  assert.deepEqual(receiptInput(draft), {
    ok: true,
    input: {
      documentType: 'DISPATCH_GUIDE',
      documentNumber: 'G-1',
      reason: 'PURCHASE',
    },
  });
  assert.deepEqual(receiptInput({ ...draft, documentType: 'NONE' }).input, {
    documentType: 'NONE',
    reason: 'PURCHASE',
  });
  assert.equal(
    receiptInput({ ...draft, documentNumber: ' ' }).error,
    'Escribe el número del documento.',
  );
  assert.equal(
    receiptInput({ ...draft, documentNumber: 'x'.repeat(31) }).error,
    'El número del documento admite hasta 30 caracteres.',
  );
  assert.equal(
    receiptInput({ ...draft, reason: '' }).error,
    'Elige el motivo de la recepción.',
  );
});

test('the supply of an order: its paths, its roles and its refusals', () => {
  assert.equal(orderDispatchPath('a/b'), '/orders/a%2Fb/dispatch');
  assert.equal(orderRejectionPath('x'), '/orders/x/rejection');
  assert.equal(orderReceptionPath('x'), '/orders/x/reception');
  assert.deepEqual(
    ['ADMIN', 'INSTRUCTOR', 'STUDENT', undefined].map(canSupplyOrders),
    [true, true, false, false],
  );
  assert.deepEqual(
    ORDER_STATUSES.map(([, label]) => label),
    [
      'Nueva',
      'En espera despacho',
      'Despacho completado',
      'Despacho parcial',
      'Solicitud rechazada',
      'Recepción completada',
      'Anulada',
    ],
  );
  const failure = (code, status = 409) =>
    orderFailureMessage(
      new ApiError({ statusCode: status, code, message: 'x' }),
    );
  assert.equal(
    failure('ORDER_INACTIVE_CONTENT'),
    'La bodega o un artículo del pedido está inactivo. Reactívalo, o rechaza o anula el pedido.',
  );
  assert.equal(
    failure('RECEPTION_STOCK_LIMIT'),
    'Un lote superaría el máximo de unidades que admite. No se recibió nada.',
  );
});
