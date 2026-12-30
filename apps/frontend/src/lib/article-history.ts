import type { Table } from './csv.ts';
import {
  MOVEMENT_TYPES,
  searchableDay,
  type MovementType,
} from './movements.ts';
import { formatDateTime, patientIdFromSearch } from './patient-record.ts';
import { STOCK_PATH, calendarDate, optionLabel } from './pharmacy.ts';

/** A line of the "Bincard" of an article, as the API answers it. */
export interface HistoryLine {
  id: string;
  kind:
    | 'OPENING'
    | 'RECEPTION'
    | 'DISPATCH'
    | 'REVERSAL'
    | 'MOVEMENT'
    | 'ANNULMENT';
  at: string | null;
  reference: { id: string; number: number } | null;
  movementType: MovementType | null;
  warehouse: { id: string; code: string; name: string } | null;
  lotNumber: string | null;
  expirationDate: string | null;
  /** Positive entering, negative leaving. */
  quantity: number;
  balance: number;
}

export interface HistoryFilters {
  warehouseId: string;
  lotNumber: string;
  /** Calendar days, YYYY-MM-DD, or empty. */
  from: string;
  to: string;
}

export const emptyHistoryFilters = (): HistoryFilters => ({
  warehouseId: '',
  lotNumber: '',
  from: '',
  to: '',
});

export function historyPath(
  medicationId: string,
  filters: HistoryFilters,
  page: number,
): string {
  const query = new globalThis.URLSearchParams({ page: String(page) });
  for (const [name, written] of Object.entries(filters)) {
    const value = written.trim();
    const day = name === 'from' || name === 'to';
    if (value && (!day || searchableDay(value))) query.set(name, value);
  }
  return `${STOCK_PATH}/${encodeURIComponent(medicationId)}/history?${query.toString()}`;
}

export const historyHref = (medicationId: string) =>
  `/app/pharmacy?view=history&article=${encodeURIComponent(medicationId)}`;

/** Every id of the API is a UUID, an article's too. */
export const articleIdFromSearch = patientIdFromSearch;

export function historyDetail({
  kind,
  movementType,
  reference,
}: Pick<HistoryLine, 'kind' | 'movementType' | 'reference'>): string {
  const number = `N.º ${reference?.number}`;
  if (kind === 'OPENING') return 'Saldo inicial';
  if (kind === 'RECEPTION') return `Recepción ${number}`;
  if (kind === 'DISPATCH') return `Despacho de la receta ${number}`;
  if (kind === 'REVERSAL') return `Despacho deshecho de la receta ${number}`;
  const movement = movementType
    ? optionLabel(MOVEMENT_TYPES, movementType)
    : 'Movimiento';
  return kind === 'ANNULMENT'
    ? `Anulación: ${movement} ${number}`
    : `${movement} ${number}`;
}

/** The entry and exit cells of a line; the opening balance is neither. */
export function historyUnits({
  kind,
  quantity,
}: Pick<HistoryLine, 'kind' | 'quantity'>): [number | '', number | ''] {
  if (kind === 'OPENING') return ['', ''];
  return quantity < 0 ? ['', -quantity] : [quantity, ''];
}

/** The history as it is exported. */
export const historyTable = (lines: readonly HistoryLine[]): Table => ({
  columns: [
    'Fecha',
    'Detalle',
    'Bodega',
    'Lote',
    'Vencimiento',
    'Entrada',
    'Salida',
    'Saldo',
  ],
  rows: lines.map((line) => [
    line.at ? formatDateTime(line.at) : '',
    historyDetail(line),
    line.warehouse?.name ?? '',
    line.lotNumber ?? '',
    line.expirationDate ? calendarDate(line.expirationDate) : '',
    ...historyUnits(line),
    line.balance,
  ]),
});
