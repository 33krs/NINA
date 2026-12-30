import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dispatchDocument,
  dispatchGuideDocument,
  isPrintShortcut,
  labelDocuments,
  movementDocument,
  orderRequestDocument,
  receptionDocument,
  voucherDocument,
} from '../src/lib/printing.ts';

const field = (document, label) =>
  document.fields.find(([name]) => name === label)?.[1];
const medication = (name, code) => ({
  id: code,
  code,
  name,
  kind: 'MEDICATION',
});

test('the print shortcut is Ctrl+P or Cmd+P, and nothing near it', () => {
  const key = (over) => ({
    key: 'p',
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...over,
  });
  assert.equal(isPrintShortcut(key({ ctrlKey: true })), true);
  assert.equal(isPrintShortcut(key({ metaKey: true })), true);
  assert.equal(isPrintShortcut(key({ ctrlKey: true, key: 'P' })), true);
  assert.equal(isPrintShortcut(key({})), false);
  assert.equal(isPrintShortcut(key({ ctrlKey: true, shiftKey: true })), false);
  assert.equal(isPrintShortcut(key({ ctrlKey: true, altKey: true })), false);
  assert.equal(isPrintShortcut(key({ ctrlKey: true, key: 's' })), false);
});

const reception = {
  id: 'r',
  number: 7,
  createdAt: '2026-03-02T15:30:00.000Z',
  warehouse: { id: 'w', code: 'F', name: 'Bodega de farmacia' },
  originType: 'INSTITUTION',
  originName: 'CENABAST',
  originRut: '61.608.700-2',
  documentType: 'INVOICE',
  documentNumber: 'F-9',
  reason: 'PURCHASE',
  receivedBy: { id: 'u', username: 'ana' },
  totalPrice: 5,
  lines: [
    {
      id: 'l1',
      medication: medication('Paracetamol', 'PAR'),
      lotNumber: '11',
      expirationDate: '2027-12-15',
      quantity: 3,
      unitPrice: 1,
    },
    {
      id: 'l2',
      medication: medication('Ibuprofeno', 'IBU'),
      lotNumber: 'OLI',
      expirationDate: '2027-04-12',
      quantity: 1,
      unitPrice: 2,
    },
  ],
};

test('a reception is printed with its lines, net price, VAT and total', () => {
  const document = receptionDocument(reception);
  assert.equal(document.title, 'Recepción de artículos');
  assert.equal(document.mark, undefined);
  assert.deepEqual(document.fields, [
    ['Correlativo', '7'],
    ['Fecha de recepción', '02-03-2026 12:30'],
    ['Tipo de origen', 'Institución'],
    ['Origen', 'CENABAST (61.608.700-2)'],
    ['Bodega', 'Bodega de farmacia'],
    ['Responsable', 'ana'],
    ['Tipo de documento', 'Factura'],
    ['Número de documento', 'F-9'],
    ['Motivo', 'Compra'],
  ]);
  assert.deepEqual(document.columns, [
    'Artículo',
    'Código',
    'Lote',
    'Vencimiento',
    'Cantidad',
    'Precio unitario',
    'Total',
  ]);
  assert.deepEqual(document.rows[0], [
    'Paracetamol',
    'PAR',
    '11',
    '15-12-2027',
    '3',
    '$1',
    '$3',
  ]);
  // The manual adds 19% VAT to the net price of the lines, rounded to pesos.
  assert.deepEqual(document.totals, [
    ['Precio neto', '$5'],
    ['IVA (19%)', '$1'],
    ['Precio total', '$6'],
  ]);
});

const movement = {
  id: 'm',
  number: 3,
  createdAt: '2026-03-02T15:30:00.000Z',
  type: 'INTERNAL_UNIT',
  reason: null,
  origin: { id: 'w', code: 'F', name: 'Bodega de farmacia' },
  destination: null,
  destinationName: 'Curaciones',
  totalQuantity: 6,
  note: null,
  annulment: null,
  recordedBy: { id: 'u', username: 'ana' },
  lines: [
    {
      id: 'l',
      quantity: 6,
      medication: medication('Amoxicilina', 'AMX'),
      lotNumber: 'A',
      expirationDate: '2027-01-31',
    },
  ],
};

test('a movement is printed with its origin, destination and units', () => {
  const document = movementDocument(movement);
  assert.equal(document.title, 'Movimiento de artículos');
  assert.equal(document.mark, undefined);
  assert.equal(
    field(document, 'Tipo de movimiento'),
    'Despacho a Unidad Interna',
  );
  assert.equal(field(document, 'Bodega de origen'), 'Bodega de farmacia');
  assert.equal(field(document, 'Destino'), 'Curaciones');
  assert.equal(field(document, 'Responsable'), 'ana');
  assert.equal(field(document, 'Motivo'), undefined);
  assert.equal(field(document, 'Observación'), undefined);
  assert.deepEqual(document.rows, [
    ['Amoxicilina', 'AMX', 'A', '31-01-2027', '6'],
  ]);
  assert.deepEqual(document.totals, [['Total de unidades', '6']]);
});

test('an annulled movement is marked on paper', () => {
  const document = movementDocument({
    ...movement,
    note: 'Turno',
    annulment: { reason: 'Error', createdAt: '2026-03-03T15:30:00.000Z' },
  });
  assert.equal(document.mark, 'ANULADO');
  assert.equal(field(document, 'Anulación'), '03-03-2026 12:30 · Error');
  assert.equal(field(document, 'Observación'), 'Turno');
});

const order = {
  id: 'o',
  number: 4,
  status: 'NEW',
  reason: 'MONTHLY',
  priority: 'URGENT',
  articleKind: 'MEDICATION',
  createdAt: '2026-03-02T15:30:00.000Z',
  createdBy: { id: 'u', username: 'ana' },
  warehouse: { id: 'w', code: 'F', name: 'Bodega de farmacia' },
  note: null,
  dispatchedAt: null,
  dispatchedBy: null,
  reception: null,
  lines: [
    { id: 'l', quantity: 8, medication: medication('Zinc', 'ZN') },
    { id: 'm', quantity: 2, medication: medication('Yodo', 'I') },
  ],
  dispatchLines: [],
};

test('the request of an order is printed, saying what state voids it', () => {
  const document = orderRequestDocument(order);
  assert.equal(document.title, 'Solicitud de pedido');
  assert.equal(document.mark, 'NO ENVIADA');
  assert.equal(field(document, 'Prioridad'), 'Urgente');
  assert.equal(field(document, 'Tipo de artículo'), 'Medicamento');
  assert.equal(field(document, 'Estado'), 'Nueva');
  assert.deepEqual(document.rows, [
    ['Zinc', 'ZN', '8'],
    ['Yodo', 'I', '2'],
  ]);
  assert.deepEqual(document.totals, [['Total de unidades', '10']]);
  const mark = (status) => orderRequestDocument({ ...order, status }).mark;
  assert.equal(mark('AWAITING_DISPATCH'), undefined);
  assert.equal(mark('RECEIVED'), undefined);
  assert.equal(mark('ANNULLED'), 'ANULADA');
  assert.equal(mark('REJECTED'), 'RECHAZADA');
});

test('the dispatch guide lists the lots sent and their prices', () => {
  const document = dispatchGuideDocument({
    ...order,
    status: 'RECEIVED',
    dispatchedAt: '2026-03-04T15:30:00.000Z',
    dispatchedBy: { id: 'i', username: 'profe' },
    reception: { number: 12 },
    dispatchLines: [
      {
        id: 'd',
        medication: medication('Zinc', 'ZN'),
        lotNumber: 'Z1',
        expirationDate: '2027-06-30',
        quantity: 8,
        unitPrice: 100,
      },
    ],
  });
  assert.equal(document.title, 'Guía de despacho');
  assert.deepEqual(document.fields, [
    ['Pedido', 'N.º 4'],
    ['Origen', 'Bodega Central'],
    ['Destino', 'Bodega de farmacia'],
    ['Fecha de despacho', '04-03-2026 12:30'],
    ['Responsable del despacho', 'profe'],
    ['Recepción', 'N.º 12'],
  ]);
  assert.deepEqual(document.rows, [
    ['Zinc', 'ZN', 'Z1', '30-06-2027', '8', '$100', '$800'],
  ]);
  assert.deepEqual(document.totals, [
    ['Precio neto', '$800'],
    ['IVA (19%)', '$152'],
    ['Precio total', '$952'],
  ]);
});

const patient = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  identificationType: 'RUN',
  rut: '30.000.000-0',
};
const prescription = {
  id: 'p',
  number: 9,
  state: 'TO_DISPATCH',
  status: 'ISSUED',
  type: null,
  validUntil: null,
  date: '2026-03-02T15:30:00.000Z',
  paperRegisteredAt: null,
  diagnosis: null,
  origin: null,
  items: [
    {
      id: 'i1',
      quantity: 21,
      posology: {
        dose: 1,
        every: 8,
        everyUnit: 'HOUR',
        duration: 7,
        durationUnit: 'DAY',
      },
      instructions: 'Con comida',
      deliveryQuantity: null,
      medication: { code: 'PAR', name: 'Paracetamol' },
    },
    {
      id: 'i2',
      quantity: 1,
      posology: null,
      instructions: null,
      deliveryQuantity: null,
      medication: { code: 'SAL', name: 'Sales' },
    },
  ],
};

test('the voucher of a prescription says for whom and how it is taken', () => {
  const document = voucherDocument(prescription, patient);
  assert.equal(document.title, 'Receta N.º 9');
  assert.equal(document.mark, undefined);
  assert.equal(field(document, 'Paciente'), 'Lovelace, Ada');
  assert.equal(field(document, 'Identificación'), 'RUT 30.000.000-0');
  assert.equal(field(document, 'Fecha'), '02-03-2026 12:30');
  assert.equal(field(document, 'Estado'), 'Emitida');
  assert.deepEqual(document.columns, ['Artículo', 'Cantidad', 'Indicación']);
  assert.equal(document.rows[0][0], 'Paracetamol');
  assert.equal(document.rows[0][1], '21');
  assert.match(document.rows[0][2], /^1 cada 8 horas por 7 días/);
  assert.match(document.rows[0][2], /Indicaciones: Con comida$/);
  assert.deepEqual(document.rows[1], ['Sales', '1', '—']);
});

test('a prescription that is no longer to be delivered says so on paper', () => {
  const mark = (over) =>
    voucherDocument({ ...prescription, ...over }, patient).mark;
  assert.equal(mark({ status: 'CANCELLED', state: 'CANCELLED' }), 'ANULADA');
  assert.equal(mark({ status: 'REJECTED', state: 'REJECTED' }), 'RECHAZADA');
  assert.equal(mark({ status: 'CLOSED', state: 'CLOSED' }), 'CERRADA');
  assert.equal(mark({ state: 'EXPIRED' }), 'CADUCADA');
});

test('the voucher of an external prescription says it is one', () => {
  const document = voucherDocument(
    { ...prescription, external: true, state: 'EXTERNAL' },
    patient,
  );
  assert.match(document.title, /^Receta externa N\.º \d+$/);
  assert.equal(field(document, 'Estado'), 'Externa');
  assert.equal(document.mark, undefined);
});

test('one label for each article chosen', () => {
  const labels = labelDocuments(prescription, patient, ['i2']);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].title, 'Sales');
  assert.equal(field(labels[0], 'Paciente'), 'Lovelace, Ada');
  assert.equal(field(labels[0], 'Receta'), 'N.º 9 · 02-03-2026 12:30');
  assert.equal(field(labels[0], 'Cantidad'), '1');
  assert.equal(field(labels[0], 'Indicación'), '—');
  assert.deepEqual(labels[0].columns, []);
  assert.equal(labelDocuments(prescription, patient, ['i1', 'i2']).length, 2);
  assert.equal(labelDocuments(prescription, patient, []).length, 0);
});

test('a periodic article says what each delivery takes', () => {
  const periodic = {
    ...prescription,
    items: [{ ...prescription.items[1], quantity: 270, deliveryQuantity: 90 }],
  };
  assert.equal(
    voucherDocument(periodic, patient).rows[0][2],
    'Se entregan 90 unidades cada 30 días',
  );
  const [label] = labelDocuments(periodic, patient, ['i2']);
  assert.equal(field(label, 'Cantidad'), '270');
  assert.equal(field(label, 'Entrega'), 'Se entregan 90 unidades cada 30 días');
});

test('paper says why a prescription or an order was voided', () => {
  const voucher = voucherDocument(
    {
      ...prescription,
      status: 'CLOSED',
      state: 'CLOSED',
      closureReason: 'Cambio de esquema',
    },
    patient,
  );
  assert.equal(field(voucher, 'Motivo'), 'Cambio de esquema');
  assert.equal(
    field(voucherDocument(prescription, patient), 'Motivo'),
    undefined,
  );
  const annulled = orderRequestDocument({
    ...order,
    status: 'ANNULLED',
    annulmentReason: 'TYPING_ERROR',
    annulmentNote: 'Se repite',
  });
  assert.equal(
    field(annulled, 'Motivo de anulación'),
    'Anulado por error de digitación · Se repite',
  );
  const rejected = orderRequestDocument({
    ...order,
    status: 'REJECTED',
    rejectionReason: 'Sin presupuesto',
  });
  assert.equal(field(rejected, 'Motivo del rechazo'), 'Sin presupuesto');
  assert.equal(
    field(orderRequestDocument(order), 'Motivo del rechazo'),
    undefined,
  );
});

test('a foreigner is identified on paper by their document', () => {
  const foreigner = {
    ...patient,
    identificationType: 'FOREIGN_NO_RUN',
    rut: null,
    foreignDocumentNumber: 'AB123456',
    foreignDocumentCountry: 'PE',
  };
  const expected = 'Extranjero sin RUN · documento AB123456 (PE)';
  assert.equal(
    field(voucherDocument(prescription, foreigner), 'Identificación'),
    expected,
  );
  const [label] = labelDocuments(prescription, foreigner, ['i1']);
  assert.equal(field(label, 'Identificación'), expected);
});

const delivery = {
  id: 'd1',
  dispensedAt: '2026-03-03T14:00:00.000Z',
  dispensedBy: { id: 'u', username: 'ana' },
  warehouse: { id: 'w', code: 'F', name: 'Bodega de farmacia' },
  recipient: null,
  homeDelivery: null,
  pickedUpByPatient: true,
  nextDispatchDate: null,
  reversal: null,
  lines: [
    {
      itemId: 'i1',
      batchId: 'b1',
      quantity: 10,
      lotNumber: 'A-1',
      expirationDate: '2027-12-15',
    },
  ],
  shortages: [],
};

test('a delivery is printed with who took it, its lots and two signatures', () => {
  const document = dispatchDocument(prescription, patient, delivery);
  assert.equal(document.title, 'Despacho de receta N.º 9');
  assert.equal(document.mark, undefined);
  assert.deepEqual(document.fields, [
    ['Paciente', 'Lovelace, Ada'],
    ['Identificación', 'RUT 30.000.000-0'],
    ['Fecha de la receta', '02-03-2026 12:30'],
    ['Fecha del despacho', '03-03-2026 11:00'],
    ['Bodega', 'Bodega de farmacia'],
    ['Entregado por', 'ana'],
    ['Retiró', 'El mismo paciente'],
  ]);
  assert.deepEqual(document.columns, [
    'Artículo',
    'Lote',
    'Vencimiento',
    'Cantidad entregada',
    'Indicación',
  ]);
  assert.equal(document.rows.length, 1);
  assert.deepEqual(document.rows[0].slice(0, 4), [
    'Paracetamol',
    'A-1',
    '15-12-2027',
    '10',
  ]);
  assert.match(String(document.rows[0][4]), /^1 cada 8 horas por 7 días/);
  assert.deepEqual(document.totals, []);
  assert.deepEqual(document.signatures, ['Quien entrega', 'Quien recibe']);
  // A lot and a date are copied by hand: neither is split in two lines.
  assert.deepEqual(document.unbroken, [1, 2]);
});

test('what a delivery left out, and when the next one is, go under it', () => {
  const document = dispatchDocument(prescription, patient, {
    ...delivery,
    nextDispatchDate: '2026-04-02',
    shortages: [{ itemId: 'i2', reason: 'OUT_OF_STOCK' }],
  });
  assert.deepEqual(document.totals, [
    ['No entregado: Sales', 'Sin Stock'],
    ['Próximo despacho', '02-04-2026'],
  ]);
});

test('who picked up a delivery is said as it was recorded', () => {
  const taken = (over) =>
    dispatchDocument(prescription, patient, {
      ...delivery,
      pickedUpByPatient: null,
      ...over,
    });
  assert.equal(
    field(
      taken({
        recipient: {
          name: 'Grace Hopper',
          rut: '11.111.111-1',
          relationship: 'Hija',
        },
      }),
      'Retiró',
    ),
    'Grace Hopper · RUN 11.111.111-1 · Hija',
  );
  const home = taken({
    homeDelivery: { responsible: 'Luis', at: '2026-03-03T18:00:00.000Z' },
  });
  assert.equal(field(home, 'Entrega a domicilio'), 'Luis · 03-03-2026 15:00');
  assert.equal(field(home, 'Retiró'), undefined);
  assert.equal(field(taken({}), 'Retiró'), 'Sin registrar');
  const unrecorded = taken({ dispensedBy: null, warehouse: null });
  assert.equal(field(unrecorded, 'Entregado por'), 'Sin registrar');
  assert.equal(field(unrecorded, 'Bodega'), 'Sin registrar');
});

test('an undone delivery says so on paper, with why', () => {
  const document = dispatchDocument(prescription, patient, {
    ...delivery,
    nextDispatchDate: '2026-04-02',
    reversal: {
      reason: 'Lote equivocado',
      createdAt: '2026-03-03T16:00:00.000Z',
      reversedBy: { id: 'u', username: 'eva' },
    },
  });
  assert.equal(document.mark, 'DESHECHO');
  assert.equal(
    field(document, 'Deshecho'),
    '03-03-2026 13:00 por eva. Motivo: Lote equivocado',
  );
  // The date it set no longer stands.
  assert.deepEqual(document.totals, []);
});
