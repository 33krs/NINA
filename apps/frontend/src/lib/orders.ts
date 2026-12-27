/** Orders of articles to the central warehouse (docs/pharmacy-inventory.md). */

import { ApiError } from './api-client.ts';
import { searchableDay, submissionOutcome } from './movements.ts';
import {
  articleLabel,
  type ArticleName,
  canManageCatalog,
  documentError,
  lotInput,
  sameLot,
  type ArticleKind,
  type DocumentType,
  type ReceptionInput,
  type ReceptionLineDraft,
  type ReceptionReason,
  type StockEntry,
} from './pharmacy.ts';

export const ORDERS_PATH = '/orders';

/** The limits of the API. */
export const MAX_ORDER_LINES = 200;
const MAX_DISPATCH_LOTS = 400;
const MAX_ORDER_QUANTITY = 1_000_000;
const MAX_NOTE = 500;

export type OrderReason = 'MONTHLY' | 'OVER_CONSUMPTION' | 'OTHER';
export type OrderPriority = 'NORMAL' | 'URGENT';
export type OrderStatus =
  | 'NEW'
  | 'AWAITING_DISPATCH'
  | 'DISPATCHED'
  | 'PARTIALLY_DISPATCHED'
  | 'REJECTED'
  | 'RECEIVED'
  | 'ANNULLED';
export type OrderAnnulmentReason =
  | 'STAFF_DECISION'
  | 'WITHDRAWN_BY_MINISTRY'
  | 'ARTICLE_REPLACED'
  | 'CONVERSION_FACTOR_CHANGED'
  | 'TYPING_ERROR'
  | 'ORDER_CLOSED'
  | 'OTHER';

type Options<T extends string> = readonly (readonly [T, string])[];

export const ORDER_REASONS: Options<OrderReason> = [
  ['MONTHLY', 'Pedido mensual'],
  ['OVER_CONSUMPTION', 'Sobre consumo'],
  ['OTHER', 'Otro'],
];
export const ORDER_PRIORITIES: Options<OrderPriority> = [
  ['NORMAL', 'Normal'],
  ['URGENT', 'Urgente'],
];
export const ORDER_STATUSES: Options<OrderStatus> = [
  ['NEW', 'Nueva'],
  ['AWAITING_DISPATCH', 'En espera despacho'],
  ['DISPATCHED', 'Despacho completado'],
  ['PARTIALLY_DISPATCHED', 'Despacho parcial'],
  ['REJECTED', 'Solicitud rechazada'],
  ['RECEIVED', 'Recepción completada'],
  ['ANNULLED', 'Anulada'],
];
/** RAYEN's reasons to annul, in the order it lists them. */
export const ORDER_ANNULMENT_REASONS: Options<OrderAnnulmentReason> = [
  ['STAFF_DECISION', 'Cancelado bajo criterio de funcionario'],
  ['WITHDRAWN_BY_MINISTRY', 'Ministerio de Salud ha retirado un medicamento'],
  ['ARTICLE_REPLACED', 'Artículo de pedido se ha modificado por uno nuevo'],
  [
    'CONVERSION_FACTOR_CHANGED',
    'Factor de conversión del artículo ha cambiado',
  ],
  ['TYPING_ERROR', 'Anulado por error de digitación'],
  ['ORDER_CLOSED', 'Anulado por cierre de pedido'],
  ['OTHER', 'Otros'],
];

interface Account {
  id: string;
  username: string;
}

export interface OrderSummary {
  id: string;
  number: number;
  status: OrderStatus;
  version: number;
  reason: OrderReason;
  priority: OrderPriority;
  articleKind: ArticleKind;
  createdAt: string;
  createdBy: Account;
  warehouse: { id: string; code: string; name: string };
  lineCount: number;
  totalQuantity: number;
}

export interface Order extends Omit<OrderSummary, 'lineCount'> {
  note: string | null;
  sentAt: string | null;
  sentBy: Account | null;
  annulledAt: string | null;
  annulledBy: Account | null;
  annulmentReason: OrderAnnulmentReason | null;
  annulmentNote: string | null;
  dispatchedAt: string | null;
  dispatchedBy: Account | null;
  rejectedAt: string | null;
  rejectedBy: Account | null;
  rejectionReason: string | null;
  reception: {
    id: string;
    number: number;
    createdAt: string;
    receivedBy: Account;
    documentType: DocumentType;
    documentNumber: string | null;
    reason: ReceptionReason;
  } | null;
  lines: { id: string; quantity: number; medication: OrderArticle }[];
  dispatchLines: {
    id: string;
    medication: OrderArticle;
    lotNumber: string;
    expirationDate: string;
    quantity: number;
    unitPrice: number;
  }[];
}

interface OrderArticle extends ArticleName {
  id: string;
  code: string;
  kind: ArticleKind;
}

export interface OrderLineDraft {
  medicationId: string;
  quantity: string;
}

export interface OrderDraft {
  reason: OrderReason;
  warehouseId: string;
  articleKind: ArticleKind;
  priority: OrderPriority;
  note: string;
  lines: OrderLineDraft[];
}

export const emptyOrderLine = (): OrderLineDraft => ({
  medicationId: '',
  quantity: '',
});

export const emptyOrderDraft = (): OrderDraft => ({
  reason: 'MONTHLY',
  warehouseId: '',
  articleKind: 'MEDICATION',
  priority: 'NORMAL',
  note: '',
  lines: [emptyOrderLine()],
});

/** Lines of one kind of article mean nothing in an order of another. */
export const withArticleKind = (
  draft: OrderDraft,
  articleKind: ArticleKind,
): OrderDraft =>
  articleKind === draft.articleKind
    ? draft
    : { ...draft, articleKind, lines: [emptyOrderLine()] };

export const draftOf = (
  order: Pick<
    Order,
    'reason' | 'articleKind' | 'priority' | 'note' | 'warehouse'
  > & { lines: { medication: { id: string }; quantity: number }[] },
): OrderDraft => ({
  reason: order.reason,
  warehouseId: order.warehouse.id,
  articleKind: order.articleKind,
  priority: order.priority,
  note: order.note ?? '',
  lines: order.lines.map(({ medication, quantity }) => ({
    medicationId: medication.id,
    quantity: String(quantity),
  })),
});

export interface ProposedLine {
  medicationId: string;
  name: string;
  minimumStock: number;
  criticalStock: number | null;
  available: number;
  /** What is missing to reach the minimum, up to what a line takes. */
  need: number;
}

/**
 * RAYEN's "Obtener pedido": the articles of the type with fewer available units
 * than their minimum. Orders on the way are not taken off.
 */
export const proposedLines = (
  stock: readonly StockEntry[],
  kind: ArticleKind,
): ProposedLine[] =>
  stock.flatMap(({ article, available }) => {
    const { minimumStock, criticalStock } = article;
    if (!article.isActive || article.kind !== kind) return [];
    if (minimumStock === null || available >= minimumStock) return [];
    return [
      {
        medicationId: article.id,
        name: articleLabel(article),
        minimumStock,
        criticalStock,
        available,
        need: Math.min(minimumStock - available, MAX_ORDER_QUANTITY),
      },
    ];
  });

/** The lines with the proposed ones; an article keeps one line, the new one. */
export function addProposed(
  lines: readonly OrderLineDraft[],
  proposed: readonly OrderLineDraft[],
): OrderLineDraft[] {
  const byArticle = new Map(
    [...lines, ...proposed]
      .filter((line) => line.medicationId)
      .map((line) => [line.medicationId, line]),
  );
  return [...byArticle.values()];
}

/** The content of an order, as POST /orders and PUT /orders/:id take it. */
export interface OrderInput {
  reason: OrderReason;
  warehouseId: string;
  articleKind: ArticleKind;
  priority: OrderPriority;
  note?: string;
  lines: { medicationId: string; quantity: number }[];
}

/** The body to send, or the first thing to correct. */
export function orderInput(
  draft: OrderDraft,
): { ok: true; input: OrderInput } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const { reason, warehouseId, articleKind, priority } = draft;
  const note = draft.note.trim();
  if (!warehouseId) return fail('Elige la bodega.');
  if (note.length > MAX_NOTE)
    return fail(`La observación admite hasta ${MAX_NOTE} caracteres.`);
  if (draft.lines.length === 0) return fail('Agrega al menos un artículo.');
  if (draft.lines.length > MAX_ORDER_LINES)
    return fail(`Un pedido admite hasta ${MAX_ORDER_LINES} artículos.`);

  const lines: OrderInput['lines'] = [];
  for (const [index, { medicationId, quantity }] of draft.lines.entries()) {
    const position = `Artículo ${index + 1}`;
    if (!medicationId) return fail(`${position}: elige un artículo.`);
    if (lines.some((line) => line.medicationId === medicationId))
      return fail(`${position}: ese artículo ya está en el pedido.`);
    const text = quantity.trim();
    const units = Number(text);
    if (!/^\d+$/.test(text) || units < 1 || units > MAX_ORDER_QUANTITY)
      return fail(
        `${position}: la cantidad es un número entero de 1 a ${MAX_ORDER_QUANTITY}.`,
      );
    lines.push({ medicationId, quantity: units });
  }
  return {
    ok: true,
    input: {
      reason,
      warehouseId,
      articleKind,
      priority,
      ...(note ? { note } : {}),
      lines,
    },
  };
}

export interface OrderFilters {
  status: OrderStatus | '';
  reason: OrderReason | '';
  /** Calendar days, YYYY-MM-DD, or empty. */
  from: string;
  to: string;
}

export const emptyOrderFilters = (): OrderFilters => ({
  status: '',
  reason: '',
  from: '',
  to: '',
});

export function ordersPath(filters: OrderFilters, page: number): string {
  const query = new globalThis.URLSearchParams({ page: String(page) });
  for (const [name, value] of Object.entries(filters)) {
    const day = name === 'from' || name === 'to';
    if (value && (!day || searchableDay(value))) query.set(name, value);
  }
  return `${ORDERS_PATH}?${query.toString()}`;
}

export const orderPath = (id: string) =>
  `${ORDERS_PATH}/${encodeURIComponent(id)}`;
export const orderSubmissionPath = (id: string) =>
  `${orderPath(id)}/submission`;
export const orderAnnulmentPath = (id: string) => `${orderPath(id)}/annulment`;
export const orderDispatchPath = (id: string) => `${orderPath(id)}/dispatch`;
export const orderRejectionPath = (id: string) => `${orderPath(id)}/rejection`;
export const orderReceptionPath = (id: string) => `${orderPath(id)}/reception`;

/** The central warehouse is played by instructors; the API decides. */
export const canSupplyOrders = canManageCatalog;

/** One lot to dispatch per article, for what was asked. */
export const dispatchDraft = (
  asked: readonly { medication: { id: string }; quantity: number }[],
): ReceptionLineDraft[] =>
  asked.map(({ medication, quantity }) => ({
    medicationId: medication.id,
    lotNumber: '',
    expirationDate: '',
    quantity: String(quantity),
    unitPrice: '',
  }));

/** The lots to send, or the first thing to correct. `today` is YYYY-MM-DD. */
export function dispatchInput(
  rows: readonly ReceptionLineDraft[],
  articleName: (medicationId: string) => string,
  today: string,
): { ok: true; lines: ReceptionInput['lines'] } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (rows.length === 0)
    return fail('Agrega al menos un lote, o rechaza la solicitud.');
  if (rows.length > MAX_DISPATCH_LOTS)
    return fail(`Un despacho admite hasta ${MAX_DISPATCH_LOTS} lotes.`);
  const lines: ReceptionInput['lines'] = [];
  for (const row of rows) {
    const name = articleName(row.medicationId);
    const read = lotInput(row, today);
    if (!read.ok) return fail(`${name}: ${read.error}`);
    if (lines.some((other) => sameLot(other, read.lot)))
      return fail(
        `${name}: ese artículo ya está con el mismo lote y vencimiento.`,
      );
    lines.push(read.lot);
  }
  return { ok: true, lines };
}

/** Whether an article gets fewer units than asked, or none. */
export const isShortDispatch = (
  asked: readonly { medication: { id: string }; quantity: number }[],
  lots: readonly { medicationId: string; quantity: number }[],
) =>
  asked.some(
    ({ medication, quantity }) =>
      lots
        .filter((lot) => lot.medicationId === medication.id)
        .reduce((sum, lot) => sum + lot.quantity, 0) < quantity,
  );

export function rejectionInput(
  text: string,
): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = text.trim();
  if (!reason) return { ok: false, error: 'Escribe el motivo del rechazo.' };
  if (reason.length > MAX_NOTE)
    return {
      ok: false,
      error: `El motivo admite hasta ${MAX_NOTE} caracteres.`,
    };
  return { ok: true, reason };
}

export interface ReceiptDraft {
  documentType: DocumentType;
  documentNumber: string;
  reason: ReceptionReason | '';
}

export interface ReceiptInput {
  documentType: DocumentType;
  documentNumber?: string;
  reason: ReceptionReason;
}

/** The document that comes with a dispatch; its lines are already known. */
export function receiptInput({
  documentType,
  documentNumber,
  reason,
}: ReceiptDraft):
  { ok: true; input: ReceiptInput } | { ok: false; error: string } {
  const number = documentNumber.trim();
  const error = documentError(documentType, number);
  if (error) return { ok: false, error };
  if (!reason) return { ok: false, error: 'Elige el motivo de la recepción.' };
  return {
    ok: true,
    input: {
      documentType,
      ...(documentType === 'NONE' ? {} : { documentNumber: number }),
      reason,
    },
  };
}

/**
 * What to tell the user when a change of an order fails. Sending the same
 * change again is safe: the API answers one that was already made.
 */
export function orderFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'ORDER_CHANGED')
      return 'El pedido cambió desde que lo abriste. Ciérralo y revisa cómo quedó.';
    if (error.code === 'ORDER_NOT_EDITABLE')
      return 'El estado del pedido ya no permite este cambio.';
    if (error.code === 'ORDER_INACTIVE_CONTENT')
      return 'La bodega o un artículo del pedido está inactivo. Reactívalo o anula el pedido.';
    if (error.code === 'RECEPTION_STOCK_LIMIT')
      return 'Un lote superaría el máximo de unidades que admite. No se recibió nada.';
    if (error.code === 'ORDER_EVENT_MISMATCH')
      return 'Ya se guardó otro pedido con este envío. Revisa la lista.';
    if (error.status === 400)
      return 'Revisa los datos: la bodega y los artículos deben seguir activos.';
  }
  if (submissionOutcome(error) === 'unconfirmed')
    return 'No se pudo confirmar si el cambio quedó guardado. Inténtalo de nuevo sin salir de esta vista: no se repetirá.';
  return 'No se pudo guardar el pedido. Inténtalo de nuevo.';
}
