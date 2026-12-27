/** Movements of stock and the expiry alert (docs/pharmacy-inventory.md). */

import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import {
  articleLabel,
  type ArticleKind,
  type ArticleName,
  type StockEntry,
} from './pharmacy.ts';

export const MOVEMENTS_PATH = '/movements';

/** The limits of the API. */
export const MAX_MOVEMENT_LINES = 50;
const MAX_MOVEMENT_QUANTITY = 1_000_000;
const MAX_RECEIVER = 120;
const MAX_NOTE = 500;
/** How far ahead a lot that expires is warned about. */
export const EXPIRY_ALERT_DAYS = 90;

export type MovementType =
  'INTERNAL_UNIT' | 'LOAN_RETURN' | 'LOAN' | 'WASTE' | 'TRANSFER' | 'DONATION';

export type MovementReason =
  | 'EXCHANGE'
  | 'DEMONSTRATION'
  | 'REGULAR'
  | 'SWAP'
  | 'EXPIRED'
  | 'DAMAGED'
  | 'LOST'
  | 'STOCK_ADJUSTMENT'
  | 'OTHER';

type Options<T extends string> = readonly (readonly [T, string])[];

/** RAYEN's types, in the order it lists them. */
export const MOVEMENT_TYPES: Options<MovementType> = [
  ['INTERNAL_UNIT', 'Despacho a Unidad Interna'],
  ['LOAN_RETURN', 'Devolución de Artículos Prestados'],
  ['LOAN', 'Préstamo de Artículos'],
  ['WASTE', 'Registrar Mermas'],
  ['TRANSFER', 'Traspaso por Almacenamiento'],
  ['DONATION', 'Traspaso por Donación'],
];

const REASONS: Partial<Record<MovementType, Options<MovementReason>>> = {
  INTERNAL_UNIT: [
    ['EXCHANGE', 'Canje'],
    ['DEMONSTRATION', 'Demostraciones'],
    ['REGULAR', 'Despacho normal'],
    ['OTHER', 'Otro'],
    ['SWAP', 'Permuta'],
  ],
  WASTE: [
    ['EXPIRED', 'Vencimiento'],
    ['DAMAGED', 'Deterioro'],
    ['LOST', 'Pérdida'],
    ['STOCK_ADJUSTMENT', 'Ajuste de inventario'],
    ['OTHER', 'Otro'],
  ],
};

/** The reasons a type takes; none for most. */
export const reasonsOf = (type: MovementType) => REASONS[type] ?? [];

/** What a type goes to. */
export const destinationOf = (
  type: MovementType,
): 'warehouse' | 'receiver' | 'none' => {
  if (type === 'TRANSFER') return 'warehouse';
  return type === 'WASTE' ? 'none' : 'receiver';
};

/** An expired lot is never delivered, lent or donated. */
const takesExpired = (type: MovementType) =>
  type === 'WASTE' || type === 'TRANSFER';

interface NamedWarehouse {
  id: string;
  code: string;
  name: string;
}

export interface MovementSummary {
  id: string;
  number: number;
  createdAt: string;
  type: MovementType;
  reason: MovementReason | null;
  origin: NamedWarehouse;
  destination: NamedWarehouse | null;
  destinationName: string | null;
  lineCount: number;
  totalQuantity: number;
  annulledAt: string | null;
}

export interface Movement extends Omit<
  MovementSummary,
  'lineCount' | 'annulledAt'
> {
  note: string | null;
  recordedBy: { id: string; username: string } | null;
  annulment: { reason: string; createdAt: string } | null;
  lines: {
    id: string;
    quantity: number;
    medication: ArticleName & { id: string; code: string; kind: ArticleKind };
    lotNumber: string;
    expirationDate: string;
  }[];
}

/** Where a movement went, as it is written in a list. */
export const movementDestination = ({
  destination,
  destinationName,
}: Pick<MovementSummary, 'destination' | 'destinationName'>) =>
  destination?.name ?? destinationName ?? '—';

export interface MovementFilters {
  type: MovementType | '';
  originWarehouseId: string;
  destinationWarehouseId: string;
  medicationId: string;
  /** Calendar days, YYYY-MM-DD, or empty. */
  from: string;
  to: string;
}

export const emptyMovementFilters = (): MovementFilters => ({
  type: '',
  originWarehouseId: '',
  destinationWarehouseId: '',
  medicationId: '',
  from: '',
  to: '',
});

/** A day the API takes; a date being typed passes through others. */
export const searchableDay = (value: string) =>
  /^[12]\d{3}-\d{2}-\d{2}$/.test(value);

/** The date filters written but not searched, by their names on screen. */
export const ignoredDates = (
  filters: Pick<MovementFilters, 'from' | 'to'>,
): string[] =>
  (
    [
      ['from', 'Desde'],
      ['to', 'Hasta'],
    ] as const
  )
    .filter(([name]) => filters[name] && !searchableDay(filters[name]))
    .map(([, label]) => label);

export function movementsPath(filters: MovementFilters, page: number): string {
  const query = new globalThis.URLSearchParams({ page: String(page) });
  for (const [name, value] of Object.entries(filters)) {
    const day = name === 'from' || name === 'to';
    if (value && (!day || searchableDay(value))) query.set(name, value);
  }
  return `${MOVEMENTS_PATH}?${query.toString()}`;
}

export const movementPath = (id: string) =>
  `${MOVEMENTS_PATH}/${encodeURIComponent(id)}`;
export const annulmentPath = (id: string) => `${movementPath(id)}/annulment`;

/** A lot a movement can take from. */
export interface OfferedLot {
  batchId: string;
  article: string;
  lotNumber: string;
  expirationDate: string;
  stock: number;
  expired: boolean;
}

/** The lots of the origin warehouse this type can take, by article and expiry. */
export function offeredLots(
  stock: readonly StockEntry[],
  warehouseId: string,
  type: MovementType,
): OfferedLot[] {
  return stock
    .flatMap(({ article, batches }) =>
      batches
        .filter(
          (lot) =>
            lot.warehouse.id === warehouseId &&
            (takesExpired(type) || !lot.expired),
        )
        .map((lot) => ({
          batchId: lot.id,
          article: articleLabel(article),
          lotNumber: lot.lotNumber,
          expirationDate: lot.expirationDate,
          stock: lot.stock,
          expired: lot.expired,
        })),
    )
    .sort(
      (a, b) =>
        a.article.localeCompare(b.article, 'es', { numeric: true }) ||
        a.expirationDate.localeCompare(b.expirationDate) ||
        a.lotNumber.localeCompare(b.lotNumber),
    );
}

/** The most of a lot one movement can take. */
const mostOf = (stock: number) => Math.min(stock, MAX_MOVEMENT_QUANTITY);

/** A quantity above what the lot has is lowered to it, as RAYEN does. */
export function loweredQuantity(
  text: string,
  stock: number | undefined,
): string {
  return stock !== undefined &&
    /^\d+$/.test(text.trim()) &&
    Number(text) > mostOf(stock)
    ? String(mostOf(stock))
    : text;
}

export interface MovementLineDraft {
  batchId: string;
  quantity: string;
}

export interface MovementDraft {
  type: MovementType;
  reason: MovementReason | '';
  originWarehouseId: string;
  destinationWarehouseId: string;
  destinationName: string;
  note: string;
  lines: MovementLineDraft[];
}

export const emptyMovementLine = (): MovementLineDraft => ({
  batchId: '',
  quantity: '',
});

export const emptyMovementDraft = (): MovementDraft => ({
  type: 'TRANSFER',
  reason: '',
  originWarehouseId: '',
  destinationWarehouseId: '',
  destinationName: '',
  note: '',
  lines: [emptyMovementLine()],
});

/** Another type has other reasons and destinations. */
export const withType = (
  draft: MovementDraft,
  type: MovementType,
): MovementDraft => ({
  ...draft,
  type,
  reason: '',
  destinationWarehouseId: '',
  destinationName: '',
});

/** The body of POST /movements, without the event id. */
export interface MovementInput {
  type: MovementType;
  originWarehouseId: string;
  reason?: MovementReason;
  destinationWarehouseId?: string;
  destinationName?: string;
  note?: string;
  lines: { batchId: string; quantity: number }[];
}

/** The body to send, or the first thing to correct. */
export function movementInput(
  draft: MovementDraft,
  offered: readonly OfferedLot[],
): { ok: true; input: MovementInput } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const { type, originWarehouseId, destinationWarehouseId } = draft;
  const destination = destinationOf(type);
  const reasons = reasonsOf(type);
  const reason = reasons.find(([key]) => key === draft.reason)?.[0];
  const receiver = draft.destinationName.trim();
  const note = draft.note.trim();
  if (!originWarehouseId) return fail('Elige la bodega de origen.');
  if (reasons.length > 0 && !reason) return fail('Elige el motivo.');
  if (
    destination === 'warehouse' &&
    (!destinationWarehouseId || destinationWarehouseId === originWarehouseId)
  )
    return fail('Elige la bodega de destino.');
  if (destination === 'receiver') {
    if (!receiver) return fail('Escribe quién recibe.');
    if (receiver.length > MAX_RECEIVER)
      return fail(`El destinatario admite hasta ${MAX_RECEIVER} caracteres.`);
  }
  if (note.length > MAX_NOTE)
    return fail(`La observación admite hasta ${MAX_NOTE} caracteres.`);
  if (draft.lines.length === 0) return fail('Agrega al menos un lote.');
  if (draft.lines.length > MAX_MOVEMENT_LINES)
    return fail(`Un movimiento admite hasta ${MAX_MOVEMENT_LINES} lotes.`);

  const lines: MovementInput['lines'] = [];
  for (const [index, line] of draft.lines.entries()) {
    const position = `Lote ${index + 1}`;
    const lot = offered.find(({ batchId }) => batchId === line.batchId);
    if (!lot) return fail(`${position}: elige un lote.`);
    if (lines.some(({ batchId }) => batchId === lot.batchId))
      return fail(`${position}: ese lote ya está en el movimiento.`);
    const text = line.quantity.trim();
    const quantity = Number(text);
    if (!/^\d+$/.test(text) || quantity < 1 || quantity > mostOf(lot.stock))
      return fail(
        `${position}: la cantidad es un número entero de 1 a ${mostOf(lot.stock)}.`,
      );
    lines.push({ batchId: lot.batchId, quantity });
  }
  return {
    ok: true,
    input: {
      type,
      originWarehouseId,
      ...(reason ? { reason } : {}),
      ...(destination === 'warehouse' ? { destinationWarehouseId } : {}),
      ...(destination === 'receiver' ? { destinationName: receiver } : {}),
      ...(note ? { note } : {}),
      lines,
    },
  };
}

export interface ExpiringLot {
  batchId: string;
  warehouse: string;
  article: string;
  lotNumber: string;
  expirationDate: string;
  stock: number;
  /** Days left; negative once it expired. */
  days: number;
}

/** A YYYY-MM-DD day as days since 1970; NaN for other text. */
const dayNumber = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? Date.parse(`${value}T00:00:00Z`) / 86_400_000
    : Number.NaN;

/** Expired lots with stock and those that expire soon, the oldest first. */
export function expiringLots(
  stock: readonly StockEntry[],
  today: string,
): ExpiringLot[] {
  return stock
    .flatMap(({ article, batches }) =>
      batches.map((lot) => ({
        batchId: lot.id,
        warehouse: lot.warehouse.name,
        article: articleLabel(article),
        lotNumber: lot.lotNumber,
        expirationDate: lot.expirationDate,
        stock: lot.stock,
        days: dayNumber(lot.expirationDate) - dayNumber(today),
      })),
    )
    .filter(({ days }) => days <= EXPIRY_ALERT_DAYS)
    .sort(
      (a, b) =>
        a.days - b.days ||
        a.article.localeCompare(b.article, 'es', { numeric: true }) ||
        a.lotNumber.localeCompare(b.lotNumber),
    );
}

export function expiryText(days: number): string {
  if (days === 0) return 'Vence hoy';
  const count = Math.abs(days);
  const unit = count === 1 ? 'día' : 'días';
  return days < 0
    ? `Caducó hace ${count} ${unit}`
    : `Vence en ${count} ${unit}`;
}

const RESERVED =
  'No se puede: recetas emitidas tienen reservadas esas unidades.';
const OVER_LIMIT = 'Un lote superaría el máximo de unidades.';

/**
 * What a failed send says about the movement. Only a refusal of its data says it
 * was not recorded. The API looks for the event before it reads the stock, so
 * sending the same data again is always safe.
 */
export function submissionOutcome(
  error: unknown,
): 'refused' | 'unconfirmed' | 'unchanged' {
  if (error instanceof SubmissionUnconfirmedError) return 'unconfirmed';
  if (!(error instanceof ApiError)) return 'unchanged';
  if (error.status >= 500) return 'unconfirmed';
  return error.status === 400 || error.status === 409 ? 'refused' : 'unchanged';
}

export const UNCONFIRMED_MOVEMENT =
  'No se pudo confirmar si el movimiento quedó registrado. Confírmalo de nuevo sin salir de esta vista: no se moverá dos veces.';

/** What to tell the user when a movement is not registered. */
export function movementFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'MOVEMENT_STOCK_SHORT')
      return 'Un lote tiene menos unidades que las pedidas. Revisa el stock.';
    if (error.code === 'MOVEMENT_STOCK_RESERVED') return RESERVED;
    if (error.code === 'MOVEMENT_STOCK_LIMIT') return OVER_LIMIT;
    if (error.code === 'MOVEMENT_EVENT_MISMATCH')
      return 'Ya se registró otro movimiento con este envío. Revisa la lista.';
    if (error.status === 400)
      return 'Revisa los datos: la bodega de destino debe seguir activa y los lotes estar en el origen.';
  }
  if (error instanceof SubmissionUnconfirmedError) return UNCONFIRMED_MOVEMENT;
  return 'No se pudo registrar el movimiento. Inténtalo de nuevo.';
}

/** What to tell the user when a movement is not annulled. */
export function annulmentFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'MOVEMENT_ALREADY_ANNULLED')
      return 'Este movimiento ya fue anulado.';
    if (error.code === 'MOVEMENT_STOCK_SHORT')
      return 'No se puede: el destino ya no tiene las unidades que habría que devolver.';
    if (error.code === 'MOVEMENT_STOCK_RESERVED') return RESERVED;
    if (error.code === 'MOVEMENT_STOCK_LIMIT') return OVER_LIMIT;
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si quedó anulado. Revisa el movimiento antes de intentarlo de nuevo.';
  return 'No se pudo anular el movimiento. Inténtalo de nuevo.';
}
