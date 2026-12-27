/** The pharmacy screens (docs/pharmacy-inventory.md). */

import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';

export type PharmacyView =
  | 'stock'
  | 'dispatch'
  | 'orders'
  | 'receptions'
  | 'movements'
  | 'history'
  | 'reports'
  | 'calendar'
  | 'catalog';

/**
 * The API serves only the listed HTML pages, so the views travel in the query
 * of the one pharmacy page, like the patient of /app/patients?id=.
 */
export const PHARMACY_VIEWS: readonly {
  id: PharmacyView;
  label: string;
  href: string;
}[] = [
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
  { id: 'history', label: 'Historial', href: '/app/pharmacy?view=history' },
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
];

/** The view a `?view=` asks for; anything else is the stock. */
export const pharmacyViewFromSearch = (raw: string | null): PharmacyView =>
  PHARMACY_VIEWS.find(({ id }) => id === raw)?.id ?? 'stock';

export const STOCK_PATH = '/stock';

export type ArticleKind = 'MEDICATION' | 'SUPPLY';

export const articleKindLabel = (kind: ArticleKind) =>
  kind === 'SUPPLY' ? 'Insumo' : 'Medicamento';

/** What names an article; its name alone does not tell two strengths apart. */
export interface ArticleName {
  name: string;
  /** Such as "500 mg". */
  strength?: string | null;
  /** Such as "comprimidos". */
  form?: string | null;
}

/**
 * How an article is always written: "Paracetamol 500 mg comprimidos". Only the
 * catalog, which has a column for each, shows the name alone.
 */
export const articleLabel = ({ name, strength, form }: ArticleName) =>
  [name, strength, form].filter(Boolean).join(' ');

/**
 * Every number with its decimals spelled out, so that text order is number
 * order: "0,25" and "0.25" are decimals, "600.000" is six hundred thousand.
 */
const sortable = (label: string) =>
  label.replace(/\d+(?:[.,]\d+)*/g, (number) => {
    const [whole, decimals = ''] = number
      .replace(/^[1-9]\d{0,2}(?:\.\d{3})+(?!\d)/, (thousands) =>
        thousands.replaceAll('.', ''),
      )
      .split(/[.,]/);
    return `${whole},${decimals.padEnd(6, '0')}`;
  });

/** Labels of articles, the lower numbers first. */
export const compareLabels = (a: string, b: string) =>
  sortable(a).localeCompare(sortable(b), 'es', { numeric: true });

/** By name and then from the lowest strength: 5 mg goes before 10 mg. */
export const compareArticles = (
  a: ArticleName & { code: string },
  b: ArticleName & { code: string },
) =>
  a.name.localeCompare(b.name, 'es') ||
  compareLabels(articleLabel(a), articleLabel(b)) ||
  a.code.localeCompare(b.code);

export interface Warehouse {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  storageOnly: boolean;
}

export interface StockLot {
  id: string;
  warehouse: Warehouse;
  lotNumber: string;
  /** A calendar day, YYYY-MM-DD. */
  expirationDate: string;
  stock: number;
  expired: boolean;
  dispensable: boolean;
}

export interface StockEntry {
  article: ArticleName & {
    id: string;
    code: string;
    kind: ArticleKind;
    isActive: boolean;
    minimumStock: number | null;
    criticalStock: number | null;
  };
  total: number;
  eligible: number;
  reserved: number;
  available: number;
  batches: StockLot[];
}

/** A YYYY-MM-DD day as it is written in Chile; other text is returned as it came. */
export function calendarDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value;
}

const folded = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('es');

/** The entries whose article has the searched text in its name, strength, form or code. */
export function filterStock<
  T extends { article: ArticleName & { code: string } },
>(entries: readonly T[], query: string): T[] {
  const wanted = folded(query.trim());
  return entries.filter(({ article }) =>
    [articleLabel(article), article.code].some((text) =>
      folded(text).includes(wanted),
    ),
  );
}

/**
 * How the available units of an article compare with its levels; '' when there
 * is nothing to warn about. A discontinued article is not warned about.
 */
export function stockAlert({
  article: { isActive, minimumStock, criticalStock },
  available,
}: {
  article: Pick<
    StockEntry['article'],
    'isActive' | 'minimumStock' | 'criticalStock'
  >;
  available: number;
}): 'Crítico' | 'Bajo el mínimo' | '' {
  if (!isActive) return '';
  if (criticalStock !== null && available <= criticalStock) return 'Crítico';
  return minimumStock !== null && available < minimumStock
    ? 'Bajo el mínimo'
    : '';
}

/** Why the units of a lot cannot be delivered; nothing when they can. */
export function lotStatus({
  expired,
  dispensable,
  warehouse,
}: Pick<StockLot, 'expired' | 'dispensable'> & {
  warehouse: Pick<Warehouse, 'isActive' | 'storageOnly'>;
}): string {
  if (expired) return 'Vencido';
  if (dispensable) return '';
  if (!warehouse.isActive) return 'Bodega inactiva';
  if (warehouse.storageOnly) return 'Bodega de almacenamiento';
  return 'No entregable';
}

export const RECEPTIONS_PATH = '/receptions';
export const WAREHOUSES_PATH = '/warehouses';
export const ARTICLES_PATH = '/articles';

export const receptionsPath = (page: number) =>
  `${RECEPTIONS_PATH}?page=${page}`;
export const receptionPath = (id: string) =>
  `${RECEPTIONS_PATH}/${encodeURIComponent(id)}`;

export interface Article extends ArticleName {
  id: string;
  code: string;
  activePrinciple: string | null;
  kind: ArticleKind;
  isActive: boolean;
  minimumStock: number | null;
  criticalStock: number | null;
  renalPrecaution: boolean;
  sentinel: boolean;
  controlled: boolean;
}

/** The marks an article can carry, and what each is called. */
export const ARTICLE_MARKS = [
  ['renalPrecaution', 'Precaución renal'],
  ['sentinel', 'Centinela'],
  ['controlled', 'Controlado'],
] as const;

export type ArticleMarks = Record<(typeof ARTICLE_MARKS)[number][0], boolean>;

/** The ones it carries, as a list in words; empty with none. */
export const articleMarks = (article: ArticleMarks) =>
  ARTICLE_MARKS.filter(([mark]) => article[mark])
    .map(([, label]) => label)
    .join(', ');

/** The limits of the API (docs/pharmacy-inventory.md). */
export const MAX_RECEPTION_LINES = 50;
const MAX_LINE_QUANTITY = 1_000_000;
const MAX_UNIT_PRICE = 10_000_000;
const MAX_STOCK_LEVEL = 1_000_000_000;

export type OriginType = 'INSTITUTION' | 'PATIENT_RETURN' | 'OTHER';
export type DocumentType = 'INVOICE' | 'DISPATCH_GUIDE' | 'RECEIPT' | 'NONE';
export type ReceptionReason =
  'PURCHASE' | 'DONATION' | 'RETURN' | 'LOAN' | 'OTHER';

export const ORIGIN_TYPES: readonly (readonly [OriginType, string])[] = [
  ['INSTITUTION', 'Institución'],
  ['PATIENT_RETURN', 'Devolución de paciente'],
  ['OTHER', 'Otro'],
];
export const DOCUMENT_TYPES: readonly (readonly [DocumentType, string])[] = [
  ['INVOICE', 'Factura'],
  ['DISPATCH_GUIDE', 'Guía de despacho'],
  ['RECEIPT', 'Boleta'],
  ['NONE', 'Sin documento'],
];
export const RECEPTION_REASONS: readonly (readonly [
  ReceptionReason,
  string,
])[] = [
  ['PURCHASE', 'Compra'],
  ['DONATION', 'Donación'],
  ['RETURN', 'Devolución'],
  ['LOAN', 'Préstamo'],
  ['OTHER', 'Otro'],
];

/** The Spanish name of a key of one of the lists above; an unknown key is kept. */
export const optionLabel = (
  options: readonly (readonly [string, string])[],
  key: string,
) => options.find(([value]) => value === key)?.[1] ?? key;

export interface ReceptionSummary {
  id: string;
  number: number;
  createdAt: string;
  warehouse: { id: string; code: string; name: string };
  originName: string;
  documentType: DocumentType;
  documentNumber: string | null;
  reason: ReceptionReason;
  lineCount: number;
  totalPrice: number;
}

export interface Reception extends Omit<ReceptionSummary, 'lineCount'> {
  receivedBy: { id: string; username: string } | null;
  originType: OriginType;
  originRut: string | null;
  lines: {
    id: string;
    medication: ArticleName & { id: string; code: string; kind: ArticleKind };
    lotNumber: string;
    expirationDate: string;
    quantity: number;
    unitPrice: number;
  }[];
}

/** One line of the form; quantity and price are the text typed. */
export interface ReceptionLineDraft {
  medicationId: string;
  lotNumber: string;
  expirationDate: string;
  quantity: string;
  unitPrice: string;
}

export interface ReceptionDraft {
  warehouseId: string;
  originType: OriginType;
  originName: string;
  originRut: string;
  documentType: DocumentType;
  documentNumber: string;
  reason: ReceptionReason;
  lines: ReceptionLineDraft[];
}

/** The body of POST /receptions, without the event id. */
export interface ReceptionInput {
  warehouseId: string;
  originType: OriginType;
  originName: string;
  originRut?: string;
  documentType: DocumentType;
  documentNumber?: string;
  reason: ReceptionReason;
  lines: {
    medicationId: string;
    lotNumber: string;
    expirationDate: string;
    quantity: number;
    unitPrice: number;
  }[];
}

export const emptyReceptionLine = (): ReceptionLineDraft => ({
  medicationId: '',
  lotNumber: '',
  expirationDate: '',
  quantity: '',
  unitPrice: '',
});

export const emptyReceptionDraft = (): ReceptionDraft => ({
  warehouseId: '',
  originType: 'INSTITUTION',
  originName: '',
  originRut: '',
  documentType: 'INVOICE',
  documentNumber: '',
  reason: 'PURCHASE',
  lines: [emptyReceptionLine()],
});

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const instant = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(instant.getTime()) && instant.toISOString().startsWith(value)
  );
}

/** The whole number written in `text`, if it is one within the limits. */
function wholeNumber(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  const value = Number(trimmed);
  return /^\d+$/.test(trimmed) && value >= min && value <= max ? value : null;
}

type Lot = ReceptionInput['lines'][number];

/** What a lot draft holds, or what to correct in it. `today` is YYYY-MM-DD. */
export function lotInput(
  line: ReceptionLineDraft,
  today: string,
): { ok: true; lot: Lot } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const lotNumber = line.lotNumber.trim();
  const { medicationId, expirationDate } = line;
  if (!medicationId) return fail('elige un artículo.');
  if (!lotNumber) return fail('escribe el lote.');
  if (lotNumber.length > 40) return fail('el lote admite hasta 40 caracteres.');
  if (!isDay(expirationDate)) return fail('escribe la fecha de vencimiento.');
  if (expirationDate < today) return fail('el lote ya está vencido.');
  const quantity = wholeNumber(line.quantity, 1, MAX_LINE_QUANTITY);
  if (quantity === null)
    return fail(`la cantidad es un número entero de 1 a ${MAX_LINE_QUANTITY}.`);
  const unitPrice = wholeNumber(line.unitPrice, 0, MAX_UNIT_PRICE);
  if (unitPrice === null)
    return fail(
      `el precio unitario es un número entero de 0 a ${MAX_UNIT_PRICE}.`,
    );
  return {
    ok: true,
    lot: { medicationId, lotNumber, expirationDate, quantity, unitPrice },
  };
}

/** Whether two lines are the same article, lot and expiry. */
export const sameLot = (a: Lot, b: Lot) =>
  a.medicationId === b.medicationId &&
  a.lotNumber === b.lotNumber &&
  a.expirationDate === b.expirationDate;

/** What to correct in the number of a document, already trimmed. */
export function documentError(
  type: DocumentType,
  number: string,
): string | null {
  if (type === 'NONE') return null;
  if (!number) return 'Escribe el número del documento.';
  if (number.length > 30)
    return 'El número del documento admite hasta 30 caracteres.';
  return null;
}

/** The body to send, or the first thing to correct. `today` is YYYY-MM-DD. */
export function receptionInput(
  draft: ReceptionDraft,
  today: string,
): { ok: true; input: ReceptionInput } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const originName = draft.originName.trim();
  const originRut = draft.originRut.trim();
  const documentNumber = draft.documentNumber.trim();
  if (!draft.warehouseId) return fail('Elige la bodega.');
  if (!originName) return fail('Escribe el origen.');
  if (originName.length > 120)
    return fail('El origen admite hasta 120 caracteres.');
  if (originRut.length > 20) return fail('El RUT admite hasta 20 caracteres.');
  const document = documentError(draft.documentType, documentNumber);
  if (document) return fail(document);
  if (draft.lines.length === 0) return fail('Agrega al menos un artículo.');
  if (draft.lines.length > MAX_RECEPTION_LINES)
    return fail(`Una recepción admite hasta ${MAX_RECEPTION_LINES} artículos.`);

  const lines: ReceptionInput['lines'] = [];
  for (const [index, line] of draft.lines.entries()) {
    const position = `Artículo ${index + 1}`;
    const read = lotInput(line, today);
    if (!read.ok) return fail(`${position}: ${read.error}`);
    if (lines.some((other) => sameLot(other, read.lot)))
      return fail(
        `${position}: ese artículo ya está con el mismo lote y vencimiento.`,
      );
    lines.push(read.lot);
  }
  return {
    ok: true,
    input: {
      warehouseId: draft.warehouseId,
      originType: draft.originType,
      originName,
      ...(originRut ? { originRut } : {}),
      documentType: draft.documentType,
      ...(draft.documentType !== 'NONE' ? { documentNumber } : {}),
      reason: draft.reason,
      lines,
    },
  };
}

/**
 * The event of a submission. Sending the same data again repeats it, so a
 * reception or a movement whose answer was lost is not recorded twice.
 */
export function submissionEventId(
  sent: Map<string, string>,
  input: object,
  create: () => string,
): string {
  const key = JSON.stringify(input);
  const eventId = sent.get(key) ?? create();
  sent.set(key, eventId);
  return eventId;
}

/**
 * Once confirmed, the same data is a new delivery. The events of other
 * submissions still unconfirmed are kept.
 */
export function forgetSubmissionEvent(
  sent: Map<string, string>,
  input: object,
): void {
  sent.delete(JSON.stringify(input));
}

const PESOS = new Intl.NumberFormat('es-CL', {
  style: 'currency',
  currency: 'CLP',
});

export const formatPesos = (amount: number) => PESOS.format(amount);

export const receptionTotal = (
  lines: readonly { quantity: number; unitPrice: number }[],
) => lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);

export const documentText = (type: DocumentType, number: string | null) =>
  [optionLabel(DOCUMENT_TYPES, type), type === 'NONE' ? null : number]
    .filter(Boolean)
    .join(' ');

/** What to tell the user when a reception is not registered. */
export function receptionFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'RECEPTION_STOCK_LIMIT')
      return 'Un lote superaría el máximo de unidades.';
    if (error.code === 'RECEPTION_EVENT_MISMATCH')
      return 'Ya se registró otra recepción con este envío. Revisa la lista.';
    if (error.status === 400)
      return 'Revisa los datos: la bodega y los artículos deben seguir activos.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si la recepción quedó registrada. Puedes confirmarla de nuevo sin cambiar los datos ni salir de esta vista: no se recibirá dos veces.';
  return 'No se pudo registrar la recepción. Inténtalo de nuevo.';
}

export const articlePath = (id: string) =>
  `${ARTICLES_PATH}/${encodeURIComponent(id)}`;
export const warehousePath = (id: string) =>
  `${WAREHOUSES_PATH}/${encodeURIComponent(id)}`;

/** The API decides; this only hides forms the role could not use. */
export const canManageCatalog = (role: string | null | undefined) =>
  role === 'ADMIN' || role === 'INSTRUCTOR';

/** What an article is edited as; the code never changes. */
export interface ArticleDraft extends ArticleMarks {
  name: string;
  /** Empty is none, like the form. */
  strength: string;
  form: string;
  kind: ArticleKind;
  activePrinciple: string;
  isActive: boolean;
  /** The text typed; empty is no level. */
  minimumStock: string;
  criticalStock: string;
}

export interface WarehouseDraft {
  name: string;
  storageOnly: boolean;
  isActive: boolean;
}

type FormResult<T> = { ok: true; input: T } | { ok: false; error: string };

const refuse = (error: string) => ({ ok: false as const, error });

function codeError(code: string, max: number): string | null {
  return new RegExp(`^[A-Z0-9][A-Z0-9-]{1,${max - 1}}$`).test(code)
    ? null
    : `El código usa de 2 a ${max} letras, números o guiones, y no empieza con guion.`;
}

function nameError(name: string, max: number): string | null {
  if (!name) return 'Escribe el nombre.';
  return name.length > max ? `El nombre admite hasta ${max} caracteres.` : null;
}

function presentationError(strength: string, form: string): string | null {
  if (strength.length > 120) return 'La dosis admite hasta 120 caracteres.';
  return form.length > 120
    ? 'La presentación admite hasta 120 caracteres.'
    : null;
}

/** The levels written in a draft, or the first thing to correct. */
function stockLevels(draft: {
  minimumStock: string;
  criticalStock: string;
}):
  | { minimumStock: number | null; criticalStock: number | null }
  | { error: string } {
  const read = (text: string) =>
    text.trim() ? wholeNumber(text, 0, MAX_STOCK_LEVEL) : null;
  const minimumStock = read(draft.minimumStock);
  const criticalStock = read(draft.criticalStock);
  const unreadable = (name: string) => ({
    error: `El stock ${name} es un número entero de 0 a ${MAX_STOCK_LEVEL}.`,
  });
  if (draft.minimumStock.trim() && minimumStock === null)
    return unreadable('mínimo');
  if (draft.criticalStock.trim() && criticalStock === null)
    return unreadable('crítico');
  return minimumStock !== null &&
    criticalStock !== null &&
    criticalStock > minimumStock
    ? { error: 'El stock crítico no puede superar el mínimo.' }
    : { minimumStock, criticalStock };
}

const NEEDS_PRINCIPLE = 'Un medicamento necesita un principio activo.';
const LONG_PRINCIPLE = 'El principio activo admite hasta 120 caracteres.';

export function articleInput(
  draft: ArticleMarks & {
    code: string;
    name: string;
    strength: string;
    form: string;
    kind: ArticleKind;
    activePrinciple: string;
    minimumStock: string;
    criticalStock: string;
  },
): FormResult<
  Partial<ArticleMarks> & {
    code: string;
    name: string;
    strength?: string;
    form?: string;
    kind: ArticleKind;
    activePrinciple?: string;
    minimumStock?: number;
    criticalStock?: number;
  }
> {
  const code = draft.code.trim().toUpperCase();
  const name = draft.name.trim();
  const activePrinciple = draft.activePrinciple.trim();
  const strength = draft.strength.trim();
  const form = draft.form.trim();
  const error =
    codeError(code, 30) ??
    nameError(name, 120) ??
    presentationError(strength, form);
  if (error) return refuse(error);
  if (draft.kind === 'MEDICATION' && !activePrinciple)
    return refuse(NEEDS_PRINCIPLE);
  if (activePrinciple.length > 120) return refuse(LONG_PRINCIPLE);
  const levels = stockLevels(draft);
  if ('error' in levels) return refuse(levels.error);
  const { minimumStock, criticalStock } = levels;
  return {
    ok: true,
    input: {
      code,
      name,
      ...(strength ? { strength } : {}),
      ...(form ? { form } : {}),
      kind: draft.kind,
      ...(activePrinciple ? { activePrinciple } : {}),
      ...(minimumStock !== null ? { minimumStock } : {}),
      ...(criticalStock !== null ? { criticalStock } : {}),
      // One left out is off.
      ...marksWhere(draft, (mark) => draft[mark]),
    },
  };
}

/** The marks of the draft that pass `sent`. */
const marksWhere = (
  draft: ArticleMarks,
  sent: (mark: keyof ArticleMarks) => boolean,
): Partial<ArticleMarks> =>
  Object.fromEntries(
    ARTICLE_MARKS.filter(([mark]) => sent(mark)).map(([mark]) => [
      mark,
      draft[mark],
    ]),
  );

const NO_CHANGES = 'No hay cambios para guardar.';

type ArticleChanges = Partial<
  Pick<Article, 'name' | 'kind' | 'isActive'> &
    ArticleMarks & {
      activePrinciple: string;
      /** null removes it, like a level. */
      strength: string | null;
      form: string | null;
      minimumStock: number | null;
      criticalStock: number | null;
    }
>;

/** The body of the PATCH: only what differs from the stored article. */
export function articleChanges(
  current: Article,
  draft: ArticleDraft,
): FormResult<ArticleChanges> {
  const name = draft.name.trim();
  const activePrinciple = draft.activePrinciple.trim();
  const stored = current.activePrinciple ?? '';
  const strength = draft.strength.trim();
  const form = draft.form.trim();
  const error = nameError(name, 120) ?? presentationError(strength, form);
  if (error) return refuse(error);
  if (stored && !activePrinciple)
    return refuse('El principio activo no se puede borrar.');
  if (
    current.kind === 'SUPPLY' &&
    draft.kind === 'MEDICATION' &&
    !activePrinciple
  )
    return refuse(NEEDS_PRINCIPLE);
  if (activePrinciple.length > 120) return refuse(LONG_PRINCIPLE);
  const levels = stockLevels(draft);
  if ('error' in levels) return refuse(levels.error);
  const { minimumStock, criticalStock } = levels;
  const input: ArticleChanges = {
    ...(name !== current.name ? { name } : {}),
    ...(strength !== (current.strength ?? '')
      ? { strength: strength || null }
      : {}),
    ...(form !== (current.form ?? '') ? { form: form || null } : {}),
    ...(draft.kind !== current.kind ? { kind: draft.kind } : {}),
    ...(activePrinciple && activePrinciple !== stored
      ? { activePrinciple }
      : {}),
    ...(draft.isActive !== current.isActive
      ? { isActive: draft.isActive }
      : {}),
    ...(minimumStock !== current.minimumStock ? { minimumStock } : {}),
    ...(criticalStock !== current.criticalStock ? { criticalStock } : {}),
    ...marksWhere(draft, (mark) => draft[mark] !== current[mark]),
  };
  return Object.keys(input).length ? { ok: true, input } : refuse(NO_CHANGES);
}

export function warehouseInput(draft: {
  code: string;
  name: string;
  storageOnly: boolean;
}): FormResult<{ code: string; name: string; storageOnly: boolean }> {
  const code = draft.code.trim().toUpperCase();
  const name = draft.name.trim();
  const error = codeError(code, 20) ?? nameError(name, 80);
  return error
    ? refuse(error)
    : { ok: true, input: { code, name, storageOnly: draft.storageOnly } };
}

export function warehouseChanges(
  current: Warehouse,
  draft: WarehouseDraft,
): FormResult<Partial<WarehouseDraft>> {
  const name = draft.name.trim();
  const error = nameError(name, 80);
  if (error) return refuse(error);
  const input: Partial<WarehouseDraft> = {
    ...(name !== current.name ? { name } : {}),
    ...(draft.storageOnly !== current.storageOnly
      ? { storageOnly: draft.storageOnly }
      : {}),
    ...(draft.isActive !== current.isActive
      ? { isActive: draft.isActive }
      : {}),
  };
  return Object.keys(input).length ? { ok: true, input } : refuse(NO_CHANGES);
}

const CATALOG_REFUSALS: Record<string, string> = {
  ARTICLE_CODE_TAKEN: 'Ya existe un artículo con ese código.',
  ARTICLE_NOT_FOUND: 'Ese artículo ya no existe. Recarga la página.',
  WAREHOUSE_CODE_TAKEN: 'Ya existe una bodega con ese código.',
  WAREHOUSE_NOT_FOUND: 'Esa bodega ya no existe. Recarga la página.',
  WAREHOUSE_STOCK_RESERVED:
    'No se puede: esa bodega respalda unidades reservadas por recetas emitidas.',
  WAREHOUSE_BUSY: 'La bodega está recibiendo stock. Inténtalo de nuevo.',
};

/** What to tell the user when a change of the catalog is not saved. */
export function catalogFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (Object.hasOwn(CATALOG_REFUSALS, error.code))
      return CATALOG_REFUSALS[error.code];
    if (error.status === 400) return 'Revisa los datos e inténtalo de nuevo.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el cambio quedó guardado. Revisa la lista antes de intentarlo de nuevo.';
  return 'No se pudo guardar el cambio. Inténtalo de nuevo.';
}
