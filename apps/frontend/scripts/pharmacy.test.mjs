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
  RECEPTIONS_PATH,
  MAX_RECEPTION_LINES,
  documentText,
  emptyReceptionDraft,
  emptyReceptionLine,
  formatPesos,
  receptionEventId,
  forgetReceptionEvent,
  receptionFailureMessage,
  receptionInput,
  receptionPath,
  receptionTotal,
  receptionsPath,
} from '../src/lib/pharmacy.ts';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';
import { queryKeys } from '../src/lib/query-keys.ts';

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

test('receptions are read a page at a time and one at a time', () => {
  assert.equal(RECEPTIONS_PATH, '/receptions');
  assert.equal(receptionsPath(1), '/receptions?page=1');
  assert.equal(receptionPath('a/b'), '/receptions/a%2Fb');
  assert.deepEqual(queryKeys.pharmacy.receptions.list(2).slice(0, 2), [
    ...queryKeys.pharmacy.receptions.all,
  ]);
  assert.deepEqual(queryKeys.pharmacy.receptions.detail('x').slice(0, 2), [
    ...queryKeys.pharmacy.receptions.all,
  ]);
});

const TODAY = '2030-06-15';
const goodLine = (over = {}) => ({
  medicationId: 'm1',
  lotNumber: ' L-1 ',
  expirationDate: '2031-01-01',
  quantity: ' 5 ',
  unitPrice: '0',
  ...over,
});
const draft = (over = {}) => ({
  ...emptyReceptionDraft(),
  warehouseId: 'w1',
  originName: ' Proveedor ',
  documentNumber: ' F-1 ',
  lines: [goodLine()],
  ...over,
});

test('a new reception starts as a purchase with an invoice and one empty line', () => {
  assert.deepEqual(emptyReceptionDraft(), {
    warehouseId: '',
    originType: 'INSTITUTION',
    originName: '',
    originRut: '',
    documentType: 'INVOICE',
    documentNumber: '',
    reason: 'PURCHASE',
    lines: [emptyReceptionLine()],
  });
});

test('a complete form becomes the body of the request, trimmed and with numbers', () => {
  assert.deepEqual(receptionInput(draft(), TODAY), {
    ok: true,
    input: {
      warehouseId: 'w1',
      originType: 'INSTITUTION',
      originName: 'Proveedor',
      documentType: 'INVOICE',
      documentNumber: 'F-1',
      reason: 'PURCHASE',
      lines: [
        {
          medicationId: 'm1',
          lotNumber: 'L-1',
          expirationDate: '2031-01-01',
          quantity: 5,
          unitPrice: 0,
        },
      ],
    },
  });
  // What was left blank is not sent; no document sends no number.
  const bare = receptionInput(
    draft({ originRut: '  ', documentType: 'NONE', documentNumber: ' ' }),
    TODAY,
  ).input;
  assert.equal('originRut' in bare, false);
  assert.equal('documentNumber' in bare, false);
  assert.equal(
    receptionInput(draft({ originRut: ' 1-9 ' }), TODAY).input.originRut,
    '1-9',
  );
});

test('the form says the first thing to correct', () => {
  const error = (over) => receptionInput(draft(over), TODAY).error;
  const lineError = (over) => error({ lines: [goodLine(over)] });
  assert.equal(error({ warehouseId: '' }), 'Elige la bodega.');
  assert.equal(error({ originName: '  ' }), 'Escribe el origen.');
  assert.equal(
    error({ originName: 'x'.repeat(121) }),
    'El origen admite hasta 120 caracteres.',
  );
  assert.equal(
    error({ originRut: '1'.repeat(21) }),
    'El RUT admite hasta 20 caracteres.',
  );
  assert.equal(
    error({ documentNumber: ' ' }),
    'Escribe el número del documento.',
  );
  assert.equal(
    error({ documentNumber: '1'.repeat(31) }),
    'El número del documento admite hasta 30 caracteres.',
  );
  assert.equal(error({ lines: [] }), 'Agrega al menos un artículo.');
  assert.equal(
    error({
      lines: Array.from({ length: MAX_RECEPTION_LINES + 1 }, (_, i) =>
        goodLine({ lotNumber: `L${i}` }),
      ),
    }),
    'Una recepción admite hasta 50 artículos.',
  );
  assert.equal(
    lineError({ medicationId: '' }),
    'Artículo 1: elige un artículo.',
  );
  assert.equal(lineError({ lotNumber: ' ' }), 'Artículo 1: escribe el lote.');
  assert.equal(
    lineError({ lotNumber: 'x'.repeat(41) }),
    'Artículo 1: el lote admite hasta 40 caracteres.',
  );
  for (const expirationDate of ['', '2031-02-30', '31-01-2031'])
    assert.equal(
      lineError({ expirationDate }),
      'Artículo 1: escribe la fecha de vencimiento.',
      expirationDate,
    );
  assert.equal(
    lineError({ expirationDate: '2030-06-14' }),
    'Artículo 1: el lote ya está vencido.',
  );
  assert.equal(
    receptionInput(
      draft({ lines: [goodLine({ expirationDate: TODAY })] }),
      TODAY,
    ).ok,
    true,
  );
  for (const quantity of ['', '0', '1000001', '1.5', '-1', '1e2'])
    assert.equal(
      lineError({ quantity }),
      'Artículo 1: la cantidad es un número entero de 1 a 1000000.',
      quantity,
    );
  for (const unitPrice of ['', '-1', '10000001', '0.5'])
    assert.equal(
      lineError({ unitPrice }),
      'Artículo 1: el precio unitario es un número entero de 0 a 10000000.',
      unitPrice,
    );
  assert.equal(
    error({ lines: [goodLine(), goodLine({ lotNumber: 'L-1' })] }),
    'Artículo 2: ese artículo ya está con el mismo lote y vencimiento.',
  );
  assert.equal(
    receptionInput(
      draft({ lines: [goodLine(), goodLine({ lotNumber: 'L-2' })] }),
      TODAY,
    ).ok,
    true,
  );
});

test('sending the same reception again repeats its event', () => {
  const sent = new Map();
  let n = 0;
  const create = () => `e${(n += 1)}`;
  const { input } = receptionInput(draft(), TODAY);
  assert.equal(receptionEventId(sent, input, create), 'e1');
  assert.equal(receptionEventId(sent, { ...input }, create), 'e1');
  assert.equal(
    receptionEventId(sent, { ...input, originName: 'Otro' }, create),
    'e2',
  );
});

test('amounts and documents are written for a person', () => {
  assert.equal(formatPesos(1234567), '$1.234.567');
  assert.equal(formatPesos(0), '$0');
  assert.equal(
    receptionTotal([
      { quantity: 3, unitPrice: 100 },
      { quantity: 2, unitPrice: 5 },
    ]),
    310,
  );
  assert.equal(documentText('INVOICE', 'F-1'), 'Factura F-1');
  assert.equal(documentText('DISPATCH_GUIDE', '7'), 'Guía de despacho 7');
  assert.equal(documentText('RECEIPT', '8'), 'Boleta 8');
  assert.equal(documentText('NONE', null), 'Sin documento');
});

test('a refused or unconfirmed reception says what to do', () => {
  const refused = (status, code) =>
    receptionFailureMessage(
      new ApiError({ statusCode: status, code, message: 'x' }),
    );
  assert.equal(
    refused(409, 'RECEPTION_STOCK_LIMIT'),
    'Un lote superaría el máximo de unidades.',
  );
  assert.equal(
    refused(409, 'RECEPTION_EVENT_MISMATCH'),
    'Ya se registró otra recepción con este envío. Revisa la lista.',
  );
  assert.equal(
    refused(400, 'VALIDATION_FAILED'),
    'Revisa los datos: la bodega y los artículos deben seguir activos.',
  );
  assert.equal(
    receptionFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si la recepción quedó registrada. Puedes confirmarla de nuevo sin cambiar los datos ni salir de esta vista: no se recibirá dos veces.',
  );
  assert.equal(
    receptionFailureMessage(new Error('boom')),
    'No se pudo registrar la recepción. Inténtalo de nuevo.',
  );
});

test('a confirmed reception forgets only its own event', () => {
  const sent = new Map();
  let created = 0;
  const create = () => `event-${(created += 1)}`;
  const unconfirmed = { originName: 'A' };
  const confirmed = { originName: 'B' };
  assert.equal(receptionEventId(sent, unconfirmed, create), 'event-1');
  assert.equal(receptionEventId(sent, confirmed, create), 'event-2');
  forgetReceptionEvent(sent, confirmed);
  assert.equal(receptionEventId(sent, unconfirmed, create), 'event-1');
  // The same data after a confirmation is another delivery.
  assert.equal(receptionEventId(sent, confirmed, create), 'event-3');
});
