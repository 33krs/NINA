import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRESCRIPTION_STATES,
  SHORTAGE_REASONS,
  canClose,
  canDeliverAgain,
  canReject,
  closureFailureMessage,
  closurePath,
  closureReason,
  dispatchFailureMessage,
  dispatchHref,
  dispatchInput,
  dispatchOutcome,
  dispatchPath,
  draftAgain,
  draftFor,
  emptyDispatchDraft,
  emptyQueueFilters,
  ignoredQueueFilters,
  lotText,
  nextDateRefusal,
  nothingDue,
  prescriptionIdFromSearch,
  prescriptionStateLabel,
  queueIdentification,
  queuePath,
  readUpcoming,
  reversalFailureMessage,
  reversalOutcome,
  reversalPath,
  reversalReason,
  reversibleDispatch,
  suggestedWarehouse,
  upcomingAppointments,
} from '../src/lib/dispatch.ts';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';

const lot = (batchId, warehouseId, stock) => ({
  batchId,
  warehouseId,
  stock,
  lotNumber: `L-${batchId}`,
  expirationDate: '2099-01-01T00:00:00.000Z',
});
const options = {
  warehouses: [
    { id: 'w1', code: 'A', name: 'Central' },
    { id: 'w2', code: 'B', name: 'Anexo' },
  ],
  items: [
    {
      itemId: 'i1',
      pendingQuantity: 6,
      dueQuantity: 6,
      deliverableByWarehouse: [
        { warehouseId: 'w1', quantity: 6 },
        { warehouseId: 'w2', quantity: 2 },
      ],
      lots: [lot('b1', 'w1', 4), lot('b2', 'w1', 5), lot('b3', 'w2', 2)],
    },
    {
      itemId: 'i2',
      pendingQuantity: 3,
      dueQuantity: 3,
      deliverableByWarehouse: [],
      lots: [],
    },
    {
      itemId: 'i3',
      pendingQuantity: 0,
      dueQuantity: 0,
      deliverableByWarehouse: [{ warehouseId: 'w1', quantity: 0 }],
      lots: [lot('b4', 'w1', 9)],
    },
  ],
  nextDispatch: null,
};
const names = { i1: 'Paracetamol', i2: 'Ibuprofeno', i3: 'Otro' };
/** The suggestion of the first warehouse, with the shortage of i2 explained. */
const ready = (part = {}) => ({
  ...draftFor(options, 'w1'),
  reasons: { i2: 'OUT_OF_STOCK' },
  ...part,
});
const errorOf = (draft) => dispatchInput(draft, options, names).error;
const refusal = (status, code) =>
  new ApiError({ statusCode: status, code, message: 'x' });

test('the states and shortage reasons are named as in RAYEN', () => {
  assert.deepEqual(PRESCRIPTION_STATES, [
    ['TO_DISPATCH', 'Por despachar'],
    ['PARTIAL', 'Pendiente'],
    ['DISPENSED', 'Despachada'],
    ['CANCELLED', 'Anulada'],
    ['REJECTED', 'Rechazada'],
    ['CLOSED', 'Cerrada'],
    ['EXPIRED', 'Caducada'],
  ]);
  assert.equal(prescriptionStateLabel('PARTIAL'), 'Pendiente');
  assert.equal(prescriptionStateLabel('OTHER'), 'OTHER');
  // Named where one is opened, and never offered as a filter of the queue.
  assert.equal(prescriptionStateLabel('EXTERNAL'), 'Externa');
  assert.ok(!PRESCRIPTION_STATES.some(([state]) => state === 'EXTERNAL'));
  assert.deepEqual(SHORTAGE_REASONS, [
    ['OUT_OF_STOCK', 'Sin Stock'],
    ['PATIENT_REFUSES', 'Paciente rechaza fármacos'],
    ['PATIENT_HAS_TREATMENT', 'Paciente aún posee tratamiento'],
  ]);
});

test('the queue is asked with the filters written, and only the valid ones', () => {
  assert.equal(queuePath(emptyQueueFilters(), 1), '/prescriptions?page=1');
  const filters = {
    patientId: 'p',
    number: ' 12 ',
    medicationId: 'm',
    state: 'PARTIAL',
    from: '2026-01-02',
    to: '2026-01-03',
  };
  assert.equal(
    queuePath(filters, 2),
    '/prescriptions?page=2&patientId=p&number=12&medicationId=m&state=PARTIAL&from=2026-01-02&to=2026-01-03',
  );
  assert.deepEqual(ignoredQueueFilters(filters), []);
  const wrong = {
    ...emptyQueueFilters(),
    number: '1e2',
    from: '0202-01-01',
    to: '2026-01-03',
  };
  assert.equal(queuePath(wrong, 1), '/prescriptions?page=1&to=2026-01-03');
  assert.deepEqual(ignoredQueueFilters(wrong), ['N.º', 'Desde']);
  assert.deepEqual(
    ignoredQueueFilters({ ...emptyQueueFilters(), number: '2147483648' }),
    ['N.º'],
  );
});

test('a patient of the queue is identified without a document it lacks', () => {
  assert.equal(
    queueIdentification({ identificationType: 'RUN', rut: '11.111.111-1' }),
    'RUT 11.111.111-1',
  );
  assert.equal(
    queueIdentification({ identificationType: 'NEWBORN_NO_RUN', rut: null }),
    'Recién nacido sin RUN',
  );
  assert.equal(
    queueIdentification({ identificationType: 'FOREIGN_NO_RUN', rut: null }),
    'Extranjero sin RUN',
  );
});

test('a link to dispatch carries the prescription, and only an id opens one', () => {
  const id = '00000000-0000-4000-8000-000000000001';
  assert.equal(
    dispatchHref(id),
    `/app/pharmacy?view=dispatch&prescription=${id}`,
  );
  assert.equal(prescriptionIdFromSearch(id), id);
  assert.equal(prescriptionIdFromSearch('nope'), null);
  assert.equal(prescriptionIdFromSearch(null), null);
  assert.equal(
    dispatchPath('p', id),
    `/patients/p/prescriptions/${id}/dispatches`,
  );
});

test('the lots that expire first are suggested, up to what can be delivered', () => {
  assert.deepEqual(draftFor(options, 'w1').quantities, { b1: '4', b2: '2' });
  assert.deepEqual(draftFor(options, 'w2').quantities, { b3: '2' });
  assert.deepEqual(draftFor(options, 'w1').reasons, {});
  assert.equal(draftFor(options, 'w1').warehouseId, 'w1');
  assert.deepEqual(emptyDispatchDraft().quantities, {});
});

test('a warehouse is suggested only when no other could deliver', () => {
  assert.equal(suggestedWarehouse(options), '');
  const onlySecond = {
    ...options,
    items: [
      {
        ...options.items[0],
        deliverableByWarehouse: [
          { warehouseId: 'w1', quantity: 0 },
          { warehouseId: 'w2', quantity: 2 },
        ],
      },
    ],
  };
  assert.equal(suggestedWarehouse(onlySecond), 'w2');
});

test('a dispatch sends every pending item with its lots and reason', () => {
  assert.deepEqual(dispatchInput(ready(), options, names), {
    ok: true,
    input: {
      warehouseId: 'w1',
      items: [
        {
          itemId: 'i1',
          lots: [
            { batchId: 'b1', quantity: 4 },
            { batchId: 'b2', quantity: 2 },
          ],
        },
        { itemId: 'i2', lots: [], reason: 'OUT_OF_STOCK' },
      ],
      pickedUpByPatient: true,
    },
  });
  // A reason chosen before the item was completed is not sent.
  const whole = dispatchInput(
    ready({ reasons: { i1: 'PATIENT_REFUSES', i2: 'OUT_OF_STOCK' } }),
    options,
    names,
  );
  assert.equal('reason' in whole.input.items[0], false);
  // Lots of another warehouse typed before changing it are not sent.
  const stray = dispatchInput(
    ready({ quantities: { b1: '4', b2: '2', b3: '1' } }),
    options,
    names,
  );
  assert.equal(stray.input.items[0].lots.length, 2);
});

test('a dispatch is checked before it is reviewed', () => {
  assert.equal(errorOf(emptyDispatchDraft()), 'Elige la bodega.');
  assert.equal(
    errorOf(ready({ reasons: {} })),
    'Ibuprofeno: elige el motivo de la entrega incompleta.',
  );
  assert.equal(
    errorOf(ready({ quantities: { b1: '1.5' } })),
    'Paracetamol: la cantidad es un número entero.',
  );
  assert.equal(
    errorOf(ready({ quantities: { b1: '5' } })),
    'Paracetamol: el lote L-b1 tiene 4 unidades.',
  );
  assert.equal(
    errorOf(ready({ quantities: { b1: '4', b2: '3' } })),
    'Paracetamol: se pueden entregar hasta 6 unidades.',
  );
  assert.equal(
    errorOf(
      ready({
        quantities: { b1: '0', b2: '' },
        reasons: { i1: 'PATIENT_REFUSES', i2: 'OUT_OF_STOCK' },
      }),
    ),
    'Entrega al menos una unidad. Si no hay nada que entregar, rechaza o cierra la receta.',
  );
});

test('a receiver and a home delivery are whole, in the time of Chile', () => {
  const incomplete = ready({
    taker: 'THIRD_PARTY',
    recipient: { rut: '1-9', name: ' ', relationship: 'Madre' },
  });
  assert.equal(
    errorOf(incomplete),
    'Completa el RUN, el nombre y el parentesco de quien retira.',
  );
  assert.equal(
    errorOf(ready({ taker: 'HOME', home: { responsible: 'Luis', at: '' } })),
    'Completa quién entrega y la fecha y hora de la entrega a domicilio.',
  );
  assert.equal(
    errorOf(
      ready({
        taker: 'HOME',
        home: { responsible: 'Luis', at: '0999-01-01T10:00' },
      }),
    ),
    'La fecha de la entrega a domicilio no es válida.',
  );
  const taken = (taker) => {
    const { recipient, homeDelivery, pickedUpByPatient } = dispatchInput(
      ready({
        taker,
        recipient: { rut: ' 1-9 ', name: ' Ana ', relationship: ' Madre ' },
        home: { responsible: ' Luis ', at: '2026-12-26T10:00' },
      }),
      options,
      names,
    ).input;
    return { recipient, homeDelivery, pickedUpByPatient };
  };
  const nobody = {
    recipient: undefined,
    homeDelivery: undefined,
    pickedUpByPatient: undefined,
  };
  // Only the data of the one chosen, though more was written.
  assert.deepEqual(taken('PATIENT'), { ...nobody, pickedUpByPatient: true });
  assert.deepEqual(taken('THIRD_PARTY'), {
    ...nobody,
    recipient: { rut: '1-9', name: 'Ana', relationship: 'Madre' },
  });
  assert.deepEqual(taken('HOME'), {
    ...nobody,
    homeDelivery: { responsible: 'Luis', at: '2026-12-26T13:00:00.000Z' },
  });
});

const made = (id, over = {}) => ({
  id,
  warehouse: { id: 'w1', code: 'A', name: 'Central' },
  recipient: null,
  homeDelivery: null,
  pickedUpByPatient: true,
  nextDispatchDate: null,
  reversal: null,
  lines: [
    { itemId: 'i1', batchId: 'b2', quantity: 2 },
    { itemId: 'i1', batchId: 'gone', quantity: 1 },
  ],
  shortages: [{ itemId: 'i2', reason: 'OUT_OF_STOCK' }],
  ...over,
});

test('only the latest dispatch that stands can be undone', () => {
  const undone = made('d3', { reversal: { reason: 'x' } });
  const dispatches = [made('d1'), made('d2'), undone];
  const idIn = (state, passive = false) =>
    reversibleDispatch({ state, dispatches }, passive)?.id;
  for (const state of ['PARTIAL', 'DISPENSED', 'EXPIRED'])
    assert.equal(idIn(state), 'd2');
  for (const state of ['CLOSED', 'CANCELLED', 'REJECTED'])
    assert.equal(idIn(state), undefined);
  assert.equal(idIn('PARTIAL', true), undefined);
  assert.equal(
    reversibleDispatch({ state: 'PARTIAL', dispatches: [undone] }, false),
    undefined,
  );
  assert.equal(
    reversalPath('p/1', 'r1', 'd1'),
    '/patients/p%2F1/prescriptions/r1/dispatches/d1/reversal',
  );
});

test('an expired prescription is not delivered again', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  const again = (state, validUntil) =>
    canDeliverAgain({ state, validUntil }, now);
  assert.equal(again('DISPENSED', '2026-12-26'), true);
  assert.equal(again('DISPENSED', null), true);
  assert.equal(again('DISPENSED', '2026-12-25'), false);
  assert.equal(again('EXPIRED', '2026-12-25'), false);
});

test('an undoing says whether the prescription can be delivered again', () => {
  assert.equal(
    reversalOutcome(true),
    'Las unidades vuelven a sus lotes y la receta queda por despachar.',
  );
  assert.equal(
    reversalOutcome(false),
    'Las unidades vuelven a sus lotes. La receta venció y no se puede volver a despachar.',
  );
});

test('a dispatch to correct starts from what it delivered', () => {
  const draft = draftAgain(options, made('d1'));
  assert.deepEqual(draft, {
    ...emptyDispatchDraft(),
    warehouseId: 'w1',
    quantities: { b2: '2' },
    reasons: { i2: 'OUT_OF_STOCK' },
  });
  const other = draftAgain(
    {
      ...options,
      nextDispatch: { date: '2027-01-10', from: '2026-12-28', to: null },
    },
    made('d1', {
      warehouse: null,
      pickedUpByPatient: null,
      nextDispatchDate: '2027-01-15',
      homeDelivery: { responsible: 'Luis', at: '2026-12-26T13:00:00.000Z' },
    }),
  );
  assert.equal(other.taker, 'HOME');
  assert.deepEqual(other.home, { responsible: 'Luis', at: '2026-12-26T10:00' });
  assert.equal(other.nextDispatchDate, '2027-01-15');
  assert.equal(
    draftAgain(options, made('d1', { recipient: { rut: '1-9' } })).taker,
    'THIRD_PARTY',
  );
});

test('a correction does not keep a next date that passed meanwhile', () => {
  const nextDispatch = { date: '2027-01-27', from: '2026-12-28', to: null };
  const passed = made('d1', { nextDispatchDate: '2026-12-27' });
  // Nothing written: the form offers the calculated one.
  assert.equal(
    draftAgain({ ...options, nextDispatch }, passed).nextDispatchDate,
    null,
  );
});

test('an undoing has a reason and says why it was refused', () => {
  assert.equal(reversalReason('  ').ok, false);
  assert.equal(reversalReason('x'.repeat(501)).ok, false);
  assert.deepEqual(reversalReason(' Error '), { ok: true, reason: 'Error' });
  assert.match(
    reversalFailureMessage(refusal(409, 'DISPENSING_NOT_LATEST')),
    /más reciente/,
  );
  assert.match(
    reversalFailureMessage(new SubmissionUnconfirmedError()),
    /No se pudo confirmar/,
  );
  assert.equal(
    reversalFailureMessage(new Error('x')),
    'No se pudo deshacer el despacho. Inténtalo de nuevo.',
  );
});

test('only a refusal of the data says a dispatch was not recorded', () => {
  assert.equal(
    dispatchOutcome(refusal(409, 'DISPENSING_IN_PROGRESS')),
    'unchanged',
  );
  assert.equal(dispatchOutcome(refusal(409, 'STOCK_RESERVED')), 'refused');
  assert.equal(
    dispatchOutcome(refusal(503, 'DISPENSING_SERVICE_UNAVAILABLE')),
    'unconfirmed',
  );
  assert.equal(
    dispatchOutcome(new SubmissionUnconfirmedError()),
    'unconfirmed',
  );
});

test('a refused dispatch says why', () => {
  assert.equal(
    dispatchFailureMessage(refusal(409, 'STOCK_RESERVED')),
    'Ese stock está reservado para otras recetas.',
  );
  assert.equal(
    dispatchFailureMessage(refusal(409, 'LOT_NOT_AVAILABLE')),
    'Un lote ya no está disponible en esa bodega. Revisa las cantidades.',
  );
  assert.equal(
    dispatchFailureMessage(refusal(409, 'PATIENT_PASSIVE')),
    'El paciente está pasivo. Reactívalo para registrar datos nuevos.',
  );
  assert.equal(
    dispatchFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si el despacho quedó registrado. Confírmalo de nuevo sin salir de esta vista: no se entregará dos veces.',
  );
  assert.equal(
    dispatchFailureMessage(new Error('x')),
    'No se pudo registrar el despacho. Inténtalo de nuevo.',
  );
});

test('closing asks for 20 characters and rejecting for a reason', () => {
  assert.deepEqual(closureReason('  corto  ', 'close'), {
    ok: false,
    error: 'El motivo de cierre tiene al menos 20 caracteres.',
  });
  assert.deepEqual(closureReason(` ${'a'.repeat(20)} `, 'close'), {
    ok: true,
    reason: 'a'.repeat(20),
  });
  assert.equal(
    closureReason('  ', 'reject').error,
    'Escribe el motivo del rechazo.',
  );
  assert.deepEqual(closureReason('x', 'reject'), { ok: true, reason: 'x' });
  assert.equal(
    closureReason('a'.repeat(501), 'reject').error,
    'El motivo admite hasta 500 caracteres.',
  );
});

test('an issued prescription closes; only one without deliveries is rejected', () => {
  const issued = { status: 'ISSUED', state: 'TO_DISPATCH' };
  const partial = { status: 'ISSUED', state: 'PARTIAL' };
  assert.equal(canClose(issued, false), true);
  assert.equal(canReject(issued, false), true);
  assert.equal(canClose(partial, false), true);
  assert.equal(canReject(partial, false), false);
  assert.equal(canClose(issued, true), false);
  assert.equal(canReject(issued, true), false);
  assert.equal(canClose({ status: 'CLOSED', state: 'CLOSED' }, false), false);
  const expired = { status: 'ISSUED', state: 'EXPIRED' };
  assert.equal(canClose(expired, false), false);
  assert.equal(canReject(expired, false), false);
  assert.equal(
    dispatchFailureMessage(refusal(409, 'PRESCRIPTION_EXPIRED')),
    'La receta caducó: no admite entregas.',
  );
  assert.equal(
    closureFailureMessage(refusal(409, 'PRESCRIPTION_EXPIRED'), 'close'),
    'La receta caducó: ya no se puede cerrar ni rechazar.',
  );
  assert.equal(
    closurePath('p', 'r', 'reject'),
    '/patients/p/prescriptions/r/reject',
  );
  assert.equal(
    closureFailureMessage(
      refusal(409, 'PRESCRIPTION_HAS_DELIVERIES'),
      'reject',
    ),
    'La receta ya tiene entregas: no se puede rechazar, pero sí cerrar.',
  );
  assert.equal(
    closureFailureMessage(new SubmissionUnconfirmedError(), 'close'),
    'No se pudo confirmar si la receta quedó cerrada. Revisa su estado antes de intentarlo de nuevo.',
  );
});

test('only the appointments still to come are shown, the next one first', () => {
  const at = (id, startTime, status = 'CONFIRMED') => ({
    id,
    startTime,
    status,
  });
  const shown = upcomingAppointments(
    [
      at('late', '2027-02-01T12:00:00Z'),
      at('cancelled', '2027-01-15T12:00:00Z', 'CANCELLED'),
      at('soon', '2027-01-01T12:00:00Z', 'PENDING'),
      at('past', '2026-01-01T12:00:00Z'),
    ],
    new Date('2026-12-25T12:00:00Z'),
  );
  assert.deepEqual(
    shown.map(({ id }) => id),
    ['soon', 'late'],
  );
});

test('a lot is written with the day it expires, whatever the time it carries', () => {
  assert.equal(
    lotText({
      lotNumber: 'A-1',
      expirationDate: '2099-01-01T00:00:00.000Z',
    }),
    'Lote A-1 · vence 01-01-2099',
  );
});

test('a closing reason of 19 characters is refused, padded or not', () => {
  const short = {
    ok: false,
    error: 'El motivo de cierre tiene al menos 20 caracteres.',
  };
  assert.deepEqual(closureReason('a'.repeat(19), 'close'), short);
  assert.deepEqual(closureReason(`   ${'a'.repeat(19)}   `, 'close'), short);
  assert.deepEqual(closureReason(' '.repeat(25), 'close'), short);
});

test('a quantity is a whole number of units, never a sign or a word', () => {
  for (const typed of ['-1', 'dos', '1e2', '1,5'])
    assert.equal(
      errorOf(ready({ quantities: { b1: typed } })),
      'Paracetamol: la cantidad es un número entero.',
      typed,
    );
});

test('nothing is suggested or taken of what is reserved for others', () => {
  const held = {
    ...options,
    items: [
      {
        ...options.items[0],
        deliverableByWarehouse: [{ warehouseId: 'w1', quantity: 0 }],
      },
    ],
  };
  assert.deepEqual(draftFor(held, 'w1').quantities, {});
  assert.equal(suggestedWarehouse(held), '');
  assert.equal(
    dispatchInput(
      { ...draftFor(held, 'w1'), quantities: { b1: '1' } },
      held,
      names,
    ).error,
    'Paracetamol: se pueden entregar hasta 0 unidades.',
  );
});

const appointment = (id, startTime, status = 'CONFIRMED') => ({
  id,
  startTime,
  status,
});
/** Serves the appointments latest first, as the API does, noting what is asked. */
const pagesOf = (items, pageSize, asked) => async (page) => {
  asked.push(page);
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize),
    meta: { total: items.length, page, pageSize },
  };
};
const today = new Date('2026-12-25T12:00:00Z');

test('the nearest appointments are read across pages until the past', async () => {
  const items = [
    appointment('far', '2027-05-01T12:00:00Z'),
    appointment('later', '2027-04-01T12:00:00Z'),
    appointment('next', '2027-01-02T12:00:00Z'),
    appointment('past', '2026-01-01T12:00:00Z'),
    appointment('older', '2025-01-01T12:00:00Z'),
  ];
  const asked = [];

  const read = await readUpcoming(pagesOf(items, 2, asked), today);

  assert.deepEqual(
    read.appointments.map(({ id }) => id),
    ['next', 'later', 'far'],
  );
  assert.equal(read.more, false);
  assert.deepEqual(asked, [1, 2]);
});

test('only the nearest twenty appointments are shown, saying there are more', async () => {
  const items = Array.from({ length: 41 }, (_, index) =>
    appointment(
      `day-${41 - index}`,
      new Date(Date.UTC(2027, 0, 41 - index, 12)).toISOString(),
    ),
  );
  const asked = [];

  const read = await readUpcoming(pagesOf(items, 20, asked), today);

  assert.equal(read.appointments.length, 20);
  assert.equal(read.appointments[0].id, 'day-1');
  assert.equal(read.appointments.at(-1).id, 'day-20');
  assert.equal(read.more, true);
  assert.deepEqual(asked, [1, 2, 3]);
});

/** The first item as delivered by periods: 6 of its 60 pending are due. */
const periodic = (due = 6, choice = {}) => ({
  ...options,
  items: [
    { ...options.items[0], pendingQuantity: 60, dueQuantity: due },
    options.items[1],
  ],
  nextDispatch: {
    date: '2027-01-24',
    from: '2026-12-26',
    to: '2027-06-23',
    closed: [],
    ...choice,
  },
});

test('only what is due is asked for of an item delivered by periods', () => {
  const offered = periodic();
  const whole = dispatchInput(ready(), offered, names);

  assert.equal('reason' in whole.input.items[0], false);
  assert.equal(
    dispatchInput(ready({ quantities: { b1: '4' } }), offered, names).error,
    'Paracetamol: elige el motivo de la entrega incompleta.',
  );
  // With nothing due it is left out, whatever is pending.
  assert.deepEqual(
    dispatchInput(
      ready({
        quantities: {},
        reasons: { i2: 'OUT_OF_STOCK' },
      }),
      periodic(0),
      names,
    ).error,
    'Entrega al menos una unidad. Si hoy no hay nada que entregar, vuelve más adelante: cerrar la receta termina las entregas que faltan.',
  );
});

test('a field left empty is accepted when no date could be calculated', () => {
  const offered = periodic(6, { date: null });
  const sent = dispatchInput(ready({ nextDispatchDate: '' }), offered, names);

  assert.equal('nextDispatchDate' in sent.input, false);
});

test('the next date is sent only when pharmacy writes one in its range', () => {
  const sent = (date, offered = periodic()) =>
    dispatchInput(ready({ nextDispatchDate: date }), offered, names);

  assert.equal(emptyDispatchDraft().nextDispatchDate, null);
  assert.equal('nextDispatchDate' in sent(null).input, false);
  assert.equal(sent('2027-02-01').input.nextDispatchDate, '2027-02-01');
  for (const date of ['', '2026-12-25', '2027-06-24', '0002-02-01'])
    assert.equal(
      sent(date).error,
      'El próximo despacho va del 26-12-2026 al 23-06-2027.',
      date,
    );
  assert.equal(
    sent('2026-12-25', periodic(6, { to: null })).error,
    'El próximo despacho es desde el 26-12-2026.',
  );
  assert.equal(
    nextDateRefusal({ from: '2026-12-26', to: '2027-06-23' }),
    'El próximo despacho va del 26-12-2026 al 23-06-2027.',
  );
  // Nothing delivered by periods: there is no date to write.
  assert.equal('nextDispatchDate' in sent('2027-02-01', options).input, false);
});

test('a dispatch refused for coming early says so', () => {
  assert.equal(
    dispatchFailureMessage(refusal(409, 'DISPENSING_NOT_DUE')),
    'Aún no corresponde entregar: espera la fecha del próximo despacho.',
  );
  assert.equal(
    dispatchFailureMessage(refusal(409, 'DISPENSING_EXCEEDS_PENDING')),
    'La cantidad supera lo que corresponde entregar.',
  );
});

test('with nothing due the prescription says until when', () => {
  const state = (due, nextDispatchDate = '2027-01-24') =>
    nothingDue({
      items: [{ dueQuantity: 0 }, { dueQuantity: due }],
      nextDispatchDate,
    });

  assert.equal(state(1), null);
  assert.equal(state(0), 'Nada que entregar hasta el 24-01-2027.');
  assert.equal(state(0, null), 'No quedan entregas dentro de la vigencia.');
});
