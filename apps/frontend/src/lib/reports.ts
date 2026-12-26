/**
 * The pharmacy reports (docs/pharmacy-inventory.md), as tables: one component
 * shows any of them, and exports and prints what it shows.
 */

import { chileDay } from './agenda.ts';
import type { Table } from './csv.ts';
import { PRESCRIPTIONS_PATH, queueIdentification } from './dispatch.ts';
import type { QueuedPatient } from './dispatch.ts';
import {
  MOVEMENT_TYPES,
  reasonsOf,
  searchableDay,
  type MovementReason,
  type MovementType,
} from './movements.ts';
import { prescriptionDate } from './paper-prescription.ts';
import { formatDateTime } from './patient-record.ts';
import {
  articleKindLabel,
  calendarDate,
  optionLabel,
  stockAlert,
  type ArticleKind,
  type StockEntry,
} from './pharmacy.ts';
import type { Prescription } from './prescriptions.ts';
import type { PrintDocument } from './printing.ts';

export const REPORTS = [
  ['critical', 'Artículos bajo stock crítico'],
  ['minimum', 'Artículos bajo stock mínimo'],
  ['dispatched', 'Artículos despachados de recetas'],
  ['movements', 'Informe por tipos de movimiento'],
  ['pending', 'Informe de recetas pendientes'],
  ['consumption', 'Consumo v/s stock actual'],
] as const;

export type ReportId = (typeof REPORTS)[number][0];

/** Whether a report is of the days asked, not of how things are now. */
export const hasPeriod = (report: ReportId) =>
  report === 'dispatched' || report === 'movements' || report === 'consumption';

const reportLabel = (report: ReportId) => optionLabel(REPORTS, report);

export const reportFileName = (report: ReportId) =>
  reportLabel(report)
    .normalize('NFD')
    .replaceAll(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-');

export interface Period {
  /** Calendar days, YYYY-MM-DD, or empty. */
  from: string;
  to: string;
}

/** The month so far. */
export function defaultPeriod(now = new Date()): Period {
  const to = chileDay(now);
  return { from: `${to.slice(0, 8)}01`, to };
}

/** Why the API would refuse the period; nothing when it takes it. */
export function periodProblem({ from, to }: Period): string {
  if (!searchableDay(from) || !searchableDay(to))
    return 'Escribe las dos fechas del período.';
  if (from > to) return 'La fecha «Desde» no puede ser posterior a «Hasta».';
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  return days > 366 ? 'El período puede ser de un año como máximo.' : '';
}

const periodQuery = ({ from, to }: Period) =>
  new globalThis.URLSearchParams({ from, to });

export const dispatchedPath = (period: Period) =>
  `/reports/dispatched?${periodQuery(period).toString()}`;

export function movementsReportPath(
  period: Period,
  type: MovementType | '',
): string {
  const query = periodQuery(period);
  if (type) query.set('type', type);
  return `/reports/movements?${query.toString()}`;
}

/**
 * A pending prescription is one dispatched in part, with deliveries still to
 * come; one never dispatched is not pending.
 */
export const pendingPath = (page: number) =>
  `${PRESCRIPTIONS_PATH}?state=PARTIAL&page=${page}`;

interface ReportArticle {
  id: string;
  code: string;
  name: string;
  kind: ArticleKind;
}

const byName = (
  a: { name: string; code: string },
  b: { name: string; code: string },
) => a.name.localeCompare(b.name, 'es') || a.code.localeCompare(b.code);

/** The reports that can be of one warehouse. */
export const isStockReport = (report: ReportId) =>
  report === 'critical' || report === 'minimum';

/** The units a warehouse holds that have not expired. */
const heldIn = ({ batches }: StockEntry, warehouseId: string) =>
  batches
    .filter((lot) => lot.warehouse.id === warehouseId && !lot.expired)
    .reduce((units, lot) => units + lot.stock, 0);

/**
 * Judged by what is available of the whole stock or, of one warehouse, by the
 * units it holds: a reservation is of an article, not of a warehouse.
 */
export function belowStockTable(
  stock: readonly StockEntry[],
  level: 'critical' | 'minimum',
  warehouseId = '',
): Table {
  const judged = warehouseId
    ? stock.map((entry) => ({
        ...entry,
        available: heldIn(entry, warehouseId),
      }))
    : stock;
  const low = judged.filter((entry) =>
    level === 'critical'
      ? stockAlert(entry) === 'Crítico'
      : entry.article.isActive &&
        entry.article.minimumStock !== null &&
        entry.available < entry.article.minimumStock,
  );
  return {
    columns: [
      'Código',
      'Artículo',
      'Tipo',
      warehouseId ? 'Stock en bodega' : 'Stock disponible',
      'Stock mínimo',
      'Stock crítico',
    ],
    rows: low
      .toSorted((a, b) => byName(a.article, b.article))
      .map(({ article, available }) => [
        article.code,
        article.name,
        articleKindLabel(article.kind),
        available,
        article.minimumStock ?? '',
        article.criticalStock ?? '',
      ]),
  };
}

export interface DispatchedArticle {
  medication: ReportArticle;
  quantity: number;
  prescriptions: number;
}

export const dispatchedTable = (rows: readonly DispatchedArticle[]): Table => ({
  columns: ['Código', 'Artículo', 'Unidades entregadas', 'Recetas'],
  rows: rows.map(({ medication, quantity, prescriptions }) => [
    medication.code,
    medication.name,
    quantity,
    prescriptions,
  ]),
});

export interface MovementReportLine {
  id: string;
  number: number;
  createdAt: string;
  type: MovementType;
  reason: MovementReason | null;
  origin: string;
  destination: string | null;
  annulled: boolean;
  medication: ReportArticle;
  lotNumber: string;
  expirationDate: string;
  quantity: number;
}

export const movementsTable = (
  lines: readonly MovementReportLine[],
): Table => ({
  columns: [
    'Tipo de movimiento',
    'N.º',
    'Fecha',
    'Motivo',
    'Origen',
    'Destino',
    'Código',
    'Artículo',
    'Lote',
    'Vencimiento',
    'Cantidad',
    'Estado',
  ],
  rows: lines.map((line) => [
    optionLabel(MOVEMENT_TYPES, line.type),
    line.number,
    formatDateTime(line.createdAt),
    line.reason ? optionLabel(reasonsOf(line.type), line.reason) : '',
    line.origin,
    line.destination ?? '',
    line.medication.code,
    line.medication.name,
    line.lotNumber,
    calendarDate(line.expirationDate),
    line.quantity,
    line.annulled ? 'Anulado' : 'Vigente',
  ]),
});

export type PendingPrescription = Pick<
  Prescription,
  'id' | 'number' | 'date' | 'paperRegisteredAt'
> & {
  patient: Pick<
    QueuedPatient,
    'firstName' | 'lastName' | 'identificationType' | 'rut'
  >;
  items: (Pick<
    Prescription['items'][number],
    'id' | 'quantity' | 'deliveredQuantity'
  > & { medication: { name: string } })[];
};

export const pendingTable = (
  prescriptions: readonly PendingPrescription[],
): Table => ({
  columns: [
    'N.º receta',
    'Fecha',
    'Paciente',
    'Identificación',
    'Artículo',
    'Recetado',
    'Entregado',
    'Pendiente',
  ],
  rows: prescriptions
    .toSorted((a, b) => a.number - b.number)
    .flatMap((prescription) =>
      prescription.items
        .filter((item) => item.quantity > item.deliveredQuantity)
        .map((item) => [
          prescription.number,
          prescriptionDate(prescription),
          `${prescription.patient.lastName}, ${prescription.patient.firstName}`,
          queueIdentification(prescription.patient),
          item.medication.name,
          item.quantity,
          item.deliveredQuantity,
          item.quantity - item.deliveredQuantity,
        ]),
    ),
});

/**
 * Consumption is what was delivered on prescriptions and what was sent to
 * internal units; every active article is listed, consumed or not.
 */
export function consumptionTable(
  stock: readonly StockEntry[],
  dispatched: readonly DispatchedArticle[],
  internal: readonly MovementReportLine[],
): Table {
  const toPatients = new Map(
    dispatched.map(({ medication, quantity }) => [medication.id, quantity]),
  );
  const toUnits = new Map<string, number>();
  for (const { medication, quantity, annulled } of internal)
    if (!annulled)
      toUnits.set(medication.id, (toUnits.get(medication.id) ?? 0) + quantity);
  // Stock leaves out a deactivated article that holds no units, so what was
  // consumed also names its articles.
  const articles = new Map(
    [
      ...dispatched.map(({ medication }) => medication),
      ...internal
        .filter(({ annulled }) => !annulled)
        .map(({ medication }) => medication),
    ].map(({ id, code, name }) => [id, { id, code, name, available: 0 }]),
  );
  for (const { article, available } of stock) {
    const { id, code, name, isActive } = article;
    if (isActive || articles.has(id))
      articles.set(id, { id, code, name, available });
  }
  return {
    columns: [
      'Código',
      'Artículo',
      'Entregado a pacientes',
      'Enviado a unidades internas',
      'Consumo',
      'Stock disponible',
    ],
    rows: [...articles.values()]
      .sort(byName)
      .map(({ id, code, name, available }) => {
        const patients = toPatients.get(id) ?? 0;
        const units = toUnits.get(id) ?? 0;
        return [code, name, patients, units, patients + units, available];
      }),
  };
}

/** A report on paper: its name, the filters that made it and its table. */
export function reportDocument(
  report: ReportId,
  period: Period,
  type: MovementType | '',
  table: Table,
  warehouse = '',
): PrintDocument {
  const fields: [string, string][] = [];
  if (isStockReport(report) && warehouse) fields.push(['Bodega', warehouse]);
  if (hasPeriod(report))
    fields.push(
      ['Desde', calendarDate(period.from)],
      ['Hasta', calendarDate(period.to)],
    );
  if (report === 'movements' && type)
    fields.push(['Tipo de movimiento', optionLabel(MOVEMENT_TYPES, type)]);
  return { title: reportLabel(report), fields, ...table };
}
