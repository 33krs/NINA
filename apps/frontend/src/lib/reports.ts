/**
 * The pharmacy reports (docs/pharmacy-inventory.md), as tables: one component
 * shows any of them, and exports and prints what it shows.
 */

import { chileDay } from './agenda.ts';
import type { Table } from './csv.ts';
import { diagnosisLabel, type Diagnosis } from './diagnoses.ts';
import {
  PRESCRIPTIONS_PATH,
  prescriptionStateLabel,
  queueIdentification,
} from './dispatch.ts';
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
  articleLabel,
  compareArticles,
  type ArticleName,
  articleKindLabel,
  calendarDate,
  optionLabel,
  stockAlert,
  type ArticleKind,
  type StockEntry,
} from './pharmacy.ts';
import {
  PRESCRIPTION_TYPE_GROUPS,
  type Prescription,
  type PrescriptionType,
} from './prescriptions.ts';
import type { PrintDocument } from './printing.ts';

export const REPORTS = [
  ['critical', 'Artículos bajo stock crítico'],
  ['minimum', 'Artículos bajo stock mínimo'],
  ['dispatched', 'Artículos despachados de recetas'],
  ['movements', 'Informe por tipos de movimiento'],
  ['pending', 'Informe de recetas pendientes'],
  ['consumption', 'Consumo v/s stock actual'],
  ['balance', 'Movimiento y saldo de artículos'],
  ['month-end', 'Stock a final de mes'],
  ['valued', 'Consolidado de recetas valorizadas'],
  ['hourly', 'Recetas despachadas por horario'],
  ['paper', 'Informe de recetas ingresadas administrativamente'],
  ['ges', 'Informe GES pacientes crónicos'],
  ['sentinel', 'Monitoreo de medicamentos centinela'],
  ['monitored', 'Pacientes que retiran centinelas y controlados'],
  ['age-diagnosis', 'Recetas por grupo etario y diagnóstico'],
] as const;

export type ReportId = (typeof REPORTS)[number][0];

const PERIOD_REPORTS: readonly ReportId[] = [
  'dispatched',
  'movements',
  'consumption',
  'balance',
  'valued',
  'hourly',
  'paper',
  'sentinel',
  'monitored',
  'age-diagnosis',
];

/** Whether a report is of the days asked, not of a month or of today. */
export const hasPeriod = (report: ReportId) => PERIOD_REPORTS.includes(report);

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

/** The current month, YYYY-MM, on the Chile clock. */
export const defaultMonth = (now = new Date()) => chileDay(now).slice(0, 7);

/** Why there is no stock at the end of a month; nothing when there is. */
export function monthProblem(month: string, now = new Date()): string {
  if (!searchableDay(`${month}-01`) || !/-(0[1-9]|1[0-2])$/.test(month))
    return 'Elige el mes.';
  return month > defaultMonth(now) ? 'Ese mes aún no llega.' : '';
}

/** The days of a month, YYYY-MM. */
export function monthPeriod(month: string): Period {
  const [year, number] = month.split('-').map(Number);
  // Day 0 of the next month is the last one of this.
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${last}` };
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

export function balancePath(period: Period, warehouseId: string): string {
  const query = periodQuery(period);
  if (warehouseId) query.set('warehouseId', warehouseId);
  return `/reports/balance?${query.toString()}`;
}

export const valuedPath = (period: Period) =>
  `/reports/valued?${periodQuery(period).toString()}`;

export const hourlyPath = (period: Period) =>
  `/reports/hourly?${periodQuery(period).toString()}`;

export const paperPath = (period: Period) =>
  `/reports/paper?${periodQuery(period).toString()}`;

/** The chronic GES patients are those of today, so it takes no days. */
export const GES_PATH = '/reports/ges';

export const sentinelPath = (period: Period) =>
  `/reports/sentinel?${periodQuery(period).toString()}`;

export const monitoredPath = (period: Period) =>
  `/reports/monitored-patients?${periodQuery(period).toString()}`;

export const ageDiagnosisPath = (period: Period) =>
  `/reports/age-diagnosis?${periodQuery(period).toString()}`;

/**
 * A pending prescription is one dispatched in part, with deliveries still to
 * come; one never dispatched is not pending.
 */
export const pendingPath = (page: number) =>
  `${PRESCRIPTIONS_PATH}?state=PARTIAL&page=${page}`;

interface ReportArticle extends ArticleName {
  id: string;
  code: string;
  kind: ArticleKind;
}

/** The reports that can be of one warehouse. */
export const isStockReport = (report: ReportId) =>
  report === 'critical' ||
  report === 'minimum' ||
  report === 'balance' ||
  report === 'month-end';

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
      .toSorted((a, b) => compareArticles(a.article, b.article))
      .map(({ article, available }) => [
        article.code,
        articleLabel(article),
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
    articleLabel(medication),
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
    articleLabel(line.medication),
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
  > & { medication: ArticleName })[];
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
          patientName(prescription.patient),
          queueIdentification(prescription.patient),
          articleLabel(item.medication),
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
    ].map((medication) => [medication.id, { ...medication, available: 0 }]),
  );
  for (const { article, available } of stock) {
    const { id, isActive } = article;
    if (isActive || articles.has(id))
      articles.set(id, { ...article, available });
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
      .sort(compareArticles)
      .map(({ id, code, available, ...article }) => {
        const patients = toPatients.get(id) ?? 0;
        const units = toUnits.get(id) ?? 0;
        return [
          code,
          articleLabel(article),
          patients,
          units,
          patients + units,
          available,
        ];
      }),
  };
}

export interface BalanceRow {
  medication: ReportArticle;
  opening: number;
  entries: number;
  exits: number;
  closing: number;
}

export const balanceTable = (rows: readonly BalanceRow[]): Table => ({
  columns: [
    'Código',
    'Artículo',
    'Saldo inicial',
    'Entradas',
    'Salidas',
    'Saldo final',
  ],
  rows: rows.map(({ medication, opening, entries, exits, closing }) => [
    medication.code,
    articleLabel(medication),
    opening,
    entries,
    exits,
    closing,
  ]),
});

/** The stock at the end of a month is what its balance closes with. */
export const monthEndTable = (rows: readonly BalanceRow[]): Table => ({
  columns: ['Código', 'Artículo', 'Saldo'],
  rows: rows.map(({ medication, closing }) => [
    medication.code,
    articleLabel(medication),
    closing,
  ]),
});

type ReportPatient = Pick<
  QueuedPatient,
  'firstName' | 'lastName' | 'identificationType' | 'rut'
>;

const patientName = ({ firstName, lastName }: ReportPatient) =>
  `${lastName}, ${firstName}`;

export interface ValuedRow {
  number: number;
  patient: ReportPatient;
  units: number;
  /** Null when nothing of it has a price. */
  value: number | null;
  unpricedUnits: number;
}

export function valuedTable(rows: readonly ValuedRow[]): Table {
  const sum = (of: (row: ValuedRow) => number) =>
    rows.reduce((total, row) => total + of(row), 0);
  const priced = rows.some((row) => row.value !== null);
  return {
    columns: [
      'N.º receta',
      'Paciente',
      'Identificación',
      'Unidades',
      'Valor ($)',
      'Unidades sin precio',
    ],
    rows: [
      ...rows.map((row) => [
        row.number,
        patientName(row.patient),
        queueIdentification(row.patient),
        row.units,
        row.value ?? '',
        row.unpricedUnits,
      ]),
      ...(rows.length
        ? [
            [
              'Total',
              '',
              '',
              sum((row) => row.units),
              priced ? sum((row) => row.value ?? 0) : '',
              sum((row) => row.unpricedUnits),
            ],
          ]
        : []),
    ],
  };
}

export interface HourlyRow {
  /** 0 to 23, on the Chile clock. */
  hour: number;
  dispensings: number;
  prescriptions: number;
  units: number;
}

export const hourlyTable = (rows: readonly HourlyRow[]): Table => ({
  columns: ['Horario', 'Despachos', 'Recetas', 'Unidades'],
  rows: rows.map(({ hour, dispensings, prescriptions, units }) => {
    const from = String(hour).padStart(2, '0');
    return [`${from}:00 a ${from}:59`, dispensings, prescriptions, units];
  }),
});

export interface PaperRow {
  id: string;
  number: number;
  date: string;
  paperRegisteredAt: string;
  patient: ReportPatient;
  type: PrescriptionType | null;
  /** Null on one attached to an encounter, which is its origin. */
  origin: string | null;
  encounterDate: string | null;
  diagnosis: Diagnosis | null;
  recordedBy: string | null;
  state: string;
}

const TYPES = PRESCRIPTION_TYPE_GROUPS.flatMap(({ types }) => types);

export const paperTable = (rows: readonly PaperRow[]): Table => ({
  columns: [
    'N.º',
    'Fecha de receta',
    'Fecha de ingreso',
    'Paciente',
    'Identificación',
    'Tipo',
    'Origen',
    'Diagnóstico',
    'Ingresada por',
    'Estado',
  ],
  rows: rows.map((row) => [
    row.number,
    prescriptionDate(row),
    formatDateTime(row.paperRegisteredAt),
    patientName(row.patient),
    queueIdentification(row.patient),
    row.type ? optionLabel(TYPES, row.type) : '',
    row.origin ??
      (row.encounterDate
        ? `Atención del ${calendarDate(chileDay(new Date(row.encounterDate)))}`
        : ''),
    row.diagnosis ? diagnosisLabel(row.diagnosis) : '',
    row.recordedBy ?? '',
    prescriptionStateLabel(row.state),
  ]),
});

/** The calendar day of Chile of an instant, as a report writes it. */
const dayOf = (instant: string) => calendarDate(chileDay(new Date(instant)));

export interface GesRow {
  patient: ReportPatient;
  age: number;
  code: string;
  gesProblem: string;
  /** A calendar day, YYYY-MM-DD. */
  startedOn: string;
  /** Null when the patient never took anything from pharmacy. */
  lastDispensedAt: string | null;
}

export const gesTable = (rows: readonly GesRow[]): Table => ({
  columns: [
    'Paciente',
    'Identificación',
    'Edad',
    'Problema GES',
    'Desde',
    'Último retiro',
  ],
  rows: rows.map((row) => [
    patientName(row.patient),
    queueIdentification(row.patient),
    row.age,
    row.gesProblem,
    calendarDate(row.startedOn),
    row.lastDispensedAt ? dayOf(row.lastDispensedAt) : '',
  ]),
});

export interface SentinelRow {
  dispensedAt: string;
  patient: ReportPatient;
  age: number;
  medication: string;
  units: number;
  prescriptionNumber: number;
  diagnosis: Diagnosis | null;
}

export const sentinelTable = (rows: readonly SentinelRow[]): Table => ({
  columns: [
    'Fecha de entrega',
    'Paciente',
    'Identificación',
    'Edad',
    'Medicamento',
    'Unidades',
    'N.º receta',
    'Diagnóstico',
  ],
  rows: rows.map((row) => [
    formatDateTime(row.dispensedAt),
    patientName(row.patient),
    queueIdentification(row.patient),
    row.age,
    row.medication,
    row.units,
    row.prescriptionNumber,
    row.diagnosis ? diagnosisLabel(row.diagnosis) : '',
  ]),
});

export interface MonitoredRow {
  patient: ReportPatient;
  medication: ArticleName & {
    id: string;
    code: string;
    sentinel: boolean;
    controlled: boolean;
  };
  retrievals: number;
  units: number;
  lastDispensedAt: string;
}

const markOf = ({ sentinel, controlled }: MonitoredRow['medication']) => {
  if (sentinel && controlled) return 'Centinela y controlado';
  return sentinel ? 'Centinela' : 'Controlado';
};

export const monitoredTable = (rows: readonly MonitoredRow[]): Table => ({
  columns: [
    'Paciente',
    'Identificación',
    'Medicamento',
    'Marca',
    'Retiros',
    'Unidades',
    'Último retiro',
  ],
  rows: rows.map((row) => [
    patientName(row.patient),
    queueIdentification(row.patient),
    articleLabel(row.medication),
    markOf(row.medication),
    row.retrievals,
    row.units,
    dayOf(row.lastDispensedAt),
  ]),
});

export interface AgeDiagnosisRow {
  fromAge: number;
  /** Null on the oldest group. */
  toAge: number | null;
  diagnosis: Diagnosis | null;
  prescriptions: number;
  patients: number;
}

export const ageDiagnosisTable = (rows: readonly AgeDiagnosisRow[]): Table => ({
  columns: ['Grupo etario', 'Diagnóstico', 'Recetas', 'Pacientes'],
  rows: rows.map(({ fromAge, toAge, diagnosis, prescriptions, patients }) => [
    toAge === null ? `${fromAge} años o más` : `${fromAge} a ${toAge} años`,
    diagnosis ? diagnosisLabel(diagnosis) : 'Sin diagnóstico',
    prescriptions,
    patients,
  ]),
});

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
  if (report === 'month-end')
    fields.push([
      'Mes',
      `${period.from.slice(5, 7)}-${period.from.slice(0, 4)}`,
    ]);
  if (report === 'movements' && type)
    fields.push(['Tipo de movimiento', optionLabel(MOVEMENT_TYPES, type)]);
  return { title: reportLabel(report), fields, ...table };
}
