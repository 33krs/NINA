import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  articleLabel,
  compareArticles,
  PHARMACY_VIEWS,
  STOCK_PATH,
  articleKindLabel,
  calendarDate,
  filterStock,
  stockAlert,
  lotStatus,
  pharmacyViewFromSearch,
  RECEPTIONS_PATH,
  MAX_RECEPTION_LINES,
  documentText,
  emptyReceptionDraft,
  emptyReceptionLine,
  formatPesos,
  submissionEventId,
  forgetSubmissionEvent,
  receptionFailureMessage,
  receptionInput,
  receptionPath,
  receptionTotal,
  receptionsPath,
  articleChanges,
  articleInput,
  articleMarks,
  articlePath,
  canManageCatalog,
  catalogFailureMessage,
  warehouseChanges,
  warehouseInput,
  warehousePath,
} from '../src/lib/pharmacy.ts';
import { ApiError, SubmissionUnconfirmedError } from '../src/lib/api-client.ts';
import { queryKeys } from '../src/lib/query-keys.ts';

test('the pharmacy views are all on the one served page', () => {
  assert.deepEqual(PHARMACY_VIEWS, [
    { id: 'stock', label: 'Stock', href: '/app/pharmacy' },
    { id: 'dispatch', label: 'Despacho', href: '/app/pharmacy?view=dispatch' },
    { id: 'orders', label: 'Pedidos', href: '/app/pharmacy?view=orders' },
    {
      id: 'receptions',
      label: 'Recepciones',
      href: '/app/pharmacy?view=receptions',
    },
    {
      id: 'movements',
      label: 'Movimientos',
      href: '/app/pharmacy?view=movements',
    },
    {
      id: 'history',
      label: 'Historial',
      href: '/app/pharmacy?view=history',
    },
    { id: 'reports', label: 'Informes', href: '/app/pharmacy?view=reports' },
    {
      id: 'calendar',
      label: 'Calendario Institucional',
      href: '/app/pharmacy?view=calendar',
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
  assert.equal(pharmacyViewFromSearch('movements'), 'movements');
  assert.equal(pharmacyViewFromSearch('history'), 'history');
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
  assert.equal(submissionEventId(sent, input, create), 'e1');
  assert.equal(submissionEventId(sent, { ...input }, create), 'e1');
  assert.equal(
    submissionEventId(sent, { ...input, originName: 'Otro' }, create),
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

test('only administrators and instructors change the catalog', () => {
  assert.equal(canManageCatalog('ADMIN'), true);
  assert.equal(canManageCatalog('INSTRUCTOR'), true);
  for (const role of ['STUDENT', 'OTHER', '', null, undefined])
    assert.equal(canManageCatalog(role), false, String(role));
  assert.equal(articlePath('a/b'), '/articles/a%2Fb');
  assert.equal(warehousePath('a/b'), '/warehouses/a%2Fb');
});

const newArticle = (over = {}) => ({
  code: ' med-10 ',
  name: ' Aspirina ',
  strength: '',
  form: '',
  kind: 'MEDICATION',
  activePrinciple: ' Ácido acetilsalicílico ',
  minimumStock: '',
  criticalStock: '',
  ...over,
});

test('a new article is sent trimmed with its code in capitals', () => {
  assert.deepEqual(articleInput(newArticle()), {
    ok: true,
    input: {
      code: 'MED-10',
      name: 'Aspirina',
      kind: 'MEDICATION',
      activePrinciple: 'Ácido acetilsalicílico',
    },
  });
  const supply = articleInput(
    newArticle({ kind: 'SUPPLY', activePrinciple: '  ' }),
  );
  assert.equal(supply.ok, true);
  assert.equal('activePrinciple' in supply.input, false);
  const error = (over) => articleInput(newArticle(over)).error;
  for (const code of ['', 'A', '-AB', 'A B', 'x'.repeat(31)])
    assert.equal(
      error({ code }),
      'El código usa de 2 a 30 letras, números o guiones, y no empieza con guion.',
      code,
    );
  assert.equal(error({ name: ' ' }), 'Escribe el nombre.');
  assert.equal(
    error({ name: 'x'.repeat(121) }),
    'El nombre admite hasta 120 caracteres.',
  );
  assert.equal(
    error({ activePrinciple: '' }),
    'Un medicamento necesita un principio activo.',
  );
  assert.equal(
    error({ activePrinciple: 'x'.repeat(121) }),
    'El principio activo admite hasta 120 caracteres.',
  );
});

const stored = {
  id: 'a1',
  code: 'MED-1',
  name: 'Aspirina',
  kind: 'MEDICATION',
  activePrinciple: 'AAS',
  isActive: true,
  minimumStock: null,
  criticalStock: null,
};
const edited = (over = {}) => ({
  name: 'Aspirina',
  strength: '',
  form: '',
  kind: 'MEDICATION',
  activePrinciple: 'AAS',
  isActive: true,
  minimumStock: '',
  criticalStock: '',
  ...over,
});

test('the stock levels of a new article are sent as numbers', () => {
  const { input } = articleInput(
    newArticle({ minimumStock: ' 20 ', criticalStock: '0' }),
  );
  assert.equal(input.minimumStock, 20);
  assert.equal(input.criticalStock, 0);
  assert.equal('minimumStock' in articleInput(newArticle()).input, false);
  assert.equal(
    articleInput(newArticle({ criticalStock: '5' })).input.criticalStock,
    5,
  );
  const error = (over) => articleInput(newArticle(over)).error;
  for (const text of ['-1', '1.5', 'x', '1000000001']) {
    assert.equal(
      error({ minimumStock: text }),
      'El stock mínimo es un número entero de 0 a 1000000000.',
      text,
    );
    assert.equal(
      error({ criticalStock: text }),
      'El stock crítico es un número entero de 0 a 1000000000.',
      text,
    );
  }
  assert.equal(
    error({ minimumStock: '4', criticalStock: '5' }),
    'El stock crítico no puede superar el mínimo.',
  );
});

test('editing the stock levels sends the ones that changed, null to remove', () => {
  const levelled = { ...stored, minimumStock: 20, criticalStock: 5 };
  const draft = (minimumStock, criticalStock) =>
    edited({ minimumStock, criticalStock });
  assert.deepEqual(articleChanges(levelled, draft('30', '5')).input, {
    minimumStock: 30,
  });
  assert.deepEqual(articleChanges(levelled, draft('', ' ')).input, {
    minimumStock: null,
    criticalStock: null,
  });
  assert.equal(
    articleChanges(levelled, draft('20', '5')).error,
    'No hay cambios para guardar.',
  );
  assert.equal(
    articleChanges(levelled, draft('4', '5')).error,
    'El stock crítico no puede superar el mínimo.',
  );
  assert.equal(
    articleChanges(levelled, draft('a', '5')).error,
    'El stock mínimo es un número entero de 0 a 1000000000.',
  );
});

test('an article is marked by comparing its levels with its available units', () => {
  const mark = (available, minimumStock, criticalStock, isActive = true) =>
    stockAlert({
      available,
      article: { isActive, minimumStock, criticalStock },
    });
  assert.equal(mark(20, 20, 5), '');
  assert.equal(mark(19, 20, 5), 'Bajo el mínimo');
  assert.equal(mark(6, 20, 5), 'Bajo el mínimo');
  assert.equal(mark(5, 20, 5), 'Crítico');
  assert.equal(mark(0, 20, 5), 'Crítico');
  assert.equal(mark(0, null, 0), 'Crítico');
  assert.equal(mark(1, null, 0), '');
  assert.equal(mark(0, 0, null), '');
  assert.equal(mark(3, 10, null), 'Bajo el mínimo');
  assert.equal(mark(0, null, null), '');
  // A discontinued article that runs out is expected.
  assert.equal(mark(0, 20, 5, false), '');
});

test('editing an article sends only what changed', () => {
  assert.deepEqual(
    articleChanges(stored, edited({ name: ' Otra ', isActive: false })),
    { ok: true, input: { name: 'Otra', isActive: false } },
  );
  assert.deepEqual(articleChanges(stored, edited({ kind: 'SUPPLY' })), {
    ok: true,
    input: { kind: 'SUPPLY' },
  });
  const error = (over) => articleChanges(stored, edited(over)).error;
  assert.equal(error({}), 'No hay cambios para guardar.');
  assert.equal(error({ name: '' }), 'Escribe el nombre.');
  assert.equal(
    error({ activePrinciple: ' ' }),
    'El principio activo no se puede borrar.',
  );
  const supply = { ...stored, kind: 'SUPPLY', activePrinciple: null };
  assert.equal(
    articleChanges(supply, edited({ activePrinciple: '' })).error,
    'Un medicamento necesita un principio activo.',
  );
  assert.deepEqual(articleChanges(supply, edited()), {
    ok: true,
    input: { kind: 'MEDICATION', activePrinciple: 'AAS' },
  });
  // A medication stored without a principle can still be renamed.
  const legacy = { ...stored, activePrinciple: null };
  assert.deepEqual(
    articleChanges(legacy, edited({ name: 'B', activePrinciple: '' })),
    { ok: true, input: { name: 'B' } },
  );
});

test('a warehouse is created and edited the same way', () => {
  assert.deepEqual(
    warehouseInput({ code: ' sur ', name: ' Bodega sur ', storageOnly: true }),
    {
      ok: true,
      input: { code: 'SUR', name: 'Bodega sur', storageOnly: true },
    },
  );
  const fresh = { code: 'SUR', name: 'Sur', storageOnly: false };
  assert.equal(
    warehouseInput({ ...fresh, code: 'x'.repeat(21) }).error,
    'El código usa de 2 a 20 letras, números o guiones, y no empieza con guion.',
  );
  assert.equal(
    warehouseInput({ ...fresh, name: '' }).error,
    'Escribe el nombre.',
  );
  assert.equal(
    warehouseInput({ ...fresh, name: 'x'.repeat(81) }).error,
    'El nombre admite hasta 80 caracteres.',
  );
  const current = {
    id: 'w',
    code: 'SUR',
    name: 'Sur',
    storageOnly: false,
    isActive: true,
  };
  const same = { name: 'Sur', storageOnly: false, isActive: true };
  assert.equal(
    warehouseChanges(current, same).error,
    'No hay cambios para guardar.',
  );
  assert.deepEqual(
    warehouseChanges(current, { ...same, storageOnly: true, isActive: false }),
    { ok: true, input: { storageOnly: true, isActive: false } },
  );
  assert.deepEqual(warehouseChanges(current, { ...same, name: ' Norte ' }), {
    ok: true,
    input: { name: 'Norte' },
  });
});

test('a refused catalog change says why', () => {
  const refused = (status, code) =>
    catalogFailureMessage(
      new ApiError({ statusCode: status, code, message: 'x' }),
    );
  assert.equal(
    refused(409, 'ARTICLE_CODE_TAKEN'),
    'Ya existe un artículo con ese código.',
  );
  assert.equal(
    refused(409, 'WAREHOUSE_CODE_TAKEN'),
    'Ya existe una bodega con ese código.',
  );
  assert.equal(
    refused(409, 'WAREHOUSE_STOCK_RESERVED'),
    'No se puede: esa bodega respalda unidades reservadas por recetas emitidas.',
  );
  assert.equal(
    refused(409, 'WAREHOUSE_BUSY'),
    'La bodega está recibiendo stock. Inténtalo de nuevo.',
  );
  assert.equal(
    refused(400, 'VALIDATION_FAILED'),
    'Revisa los datos e inténtalo de nuevo.',
  );
  assert.equal(
    catalogFailureMessage(new SubmissionUnconfirmedError()),
    'No se pudo confirmar si el cambio quedó guardado. Revisa la lista antes de intentarlo de nuevo.',
  );
  assert.equal(
    catalogFailureMessage(new Error('boom')),
    'No se pudo guardar el cambio. Inténtalo de nuevo.',
  );
});

test('a confirmed reception forgets only its own event', () => {
  const sent = new Map();
  let created = 0;
  const create = () => `event-${(created += 1)}`;
  const unconfirmed = { originName: 'A' };
  const confirmed = { originName: 'B' };
  assert.equal(submissionEventId(sent, unconfirmed, create), 'event-1');
  assert.equal(submissionEventId(sent, confirmed, create), 'event-2');
  forgetSubmissionEvent(sent, confirmed);
  assert.equal(submissionEventId(sent, unconfirmed, create), 'event-1');
  // The same data after a confirmation is another delivery.
  assert.equal(submissionEventId(sent, confirmed, create), 'event-3');
});

const UNMARKED = {
  renalPrecaution: false,
  sentinel: false,
  controlled: false,
};

test('a new article sends the marks that are checked', () => {
  const { input } = articleInput(
    newArticle({ ...UNMARKED, renalPrecaution: true, controlled: true }),
  );
  assert.equal(input.renalPrecaution, true);
  assert.equal(input.controlled, true);
  assert.equal('sentinel' in input, false);
});

test('editing the marks sends the ones that changed', () => {
  const current = { ...stored, ...UNMARKED, sentinel: true };
  assert.deepEqual(
    articleChanges(current, edited({ ...UNMARKED, renalPrecaution: true })),
    { ok: true, input: { renalPrecaution: true, sentinel: false } },
  );
});

test('the marks of an article are said in words', () => {
  assert.equal(
    articleMarks({ ...UNMARKED, renalPrecaution: true, controlled: true }),
    'Precaución renal, Controlado',
  );
  assert.equal(articleMarks(UNMARKED), '');
});

test('an article is always written with its strength and form', () => {
  assert.equal(
    articleLabel({
      name: 'Paracetamol',
      strength: '500 mg',
      form: 'comprimidos',
    }),
    'Paracetamol 500 mg comprimidos',
  );
  assert.equal(
    articleLabel({ name: 'Guante', strength: null, form: null }),
    'Guante',
  );
  const losartan = (strength, code) => ({ name: 'Losartán', strength, code });
  assert.deepEqual(
    [losartan('100 mg', 'A'), losartan('50 mg', 'C'), losartan('50 mg', 'B')]
      .sort(compareArticles)
      .map(({ code }) => code),
    ['B', 'C', 'A'],
  );
});

test('strengths with decimals and thousands are ordered by their value', () => {
  const inOrder = [
    '0,005 mg',
    '0.125 mg',
    '0,25 mg',
    '0,5 mg',
    '1 mg',
    '2.5 mg',
    '600.000 UI',
    '1.200.000 UI',
  ];
  assert.deepEqual(
    [...inOrder]
      .reverse()
      .map((strength) => ({ name: 'Sintético', strength, code: 'S' }))
      .sort(compareArticles)
      .map(({ strength }) => strength),
    inOrder,
  );
});

test('stock is searched by strength too', () => {
  const entry = (strength) => ({
    article: { name: 'Losartán', strength, code: 'L' },
  });
  assert.deepEqual(
    filterStock([entry('50 mg'), entry('100 mg')], 'losartan 100'),
    [entry('100 mg')],
  );
});

test('the strength and the form are sent apart and can be removed', () => {
  const { input } = articleInput(
    newArticle({ strength: ' 500 mg ', form: 'jarabe' }),
  );
  assert.equal(input.strength, '500 mg');
  assert.equal(input.form, 'jarabe');
  assert.equal('strength' in articleInput(newArticle()).input, false);
  const current = { ...stored, strength: '500 mg', form: 'jarabe' };
  assert.deepEqual(
    articleChanges(current, edited({ strength: '500 mg', form: ' ' })),
    { ok: true, input: { form: null } },
  );
  assert.equal(
    articleChanges(current, edited({ strength: 'x'.repeat(121) })).error,
    'La dosis admite hasta 120 caracteres.',
  );
});
