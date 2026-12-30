/**
 * What is printed of pharmacy (docs/pharmacy-inventory.md), as data: one
 * component draws any of these, and the browser makes the PDF.
 */

/* global KeyboardEvent */
import type { Table } from './csv.ts';
import {
  SHORTAGE_REASONS,
  type Dispatch,
  type QueuedPatient,
} from './dispatch.ts';
import {
  MOVEMENT_TYPES,
  movementDestination,
  reasonsOf,
  type Movement,
} from './movements.ts';
import {
  ORDER_ANNULMENT_REASONS,
  ORDER_PRIORITIES,
  ORDER_REASONS,
  ORDER_STATUSES,
  type Order,
  type OrderStatus,
} from './orders.ts';
import { paperLines, prescriptionDate } from './paper-prescription.ts';
import { formatDateTime, formatDay } from './patient-record.ts';
import {
  articleLabel,
  type ArticleName,
  articleKindLabel,
  calendarDate,
  formatPesos,
  optionLabel,
  ORIGIN_TYPES,
  DOCUMENT_TYPES,
  RECEPTION_REASONS,
  type Reception,
} from './pharmacy.ts';
import {
  deliveryLine,
  posologyLine,
  prescriptionStatusLabel,
  prescriptionTypeLine,
  type Prescription,
} from './prescriptions.ts';
import { patientIdentification } from './patients.ts';

type Pairs = readonly (readonly [string, string])[];

/** The keys that print the page: Ctrl+P, or Cmd+P on a Mac. */
export const isPrintShortcut = ({
  key,
  ctrlKey,
  metaKey,
  shiftKey,
  altKey,
}: Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'
>): boolean =>
  (ctrlKey || metaKey) && !shiftKey && !altKey && key.toLowerCase() === 'p';

/** What is printed: a header of fields and, under it, a table. */
export interface PrintDocument extends Table {
  title: string;
  /** What voids it or must not be missed: annulled, rejected… */
  mark?: string;
  fields: Pairs;
  /** What is summed up or still pending, under the table. */
  totals?: Pairs;
  /** Who signs the sheet, one line each. */
  signatures?: readonly string[];
  /** Repeated at the top of every page the sheet runs onto. */
  running?: string;
  /** The columns whose cells stay on one line, by position. */
  unbroken?: readonly number[];
  /** Headed parts, after the table. */
  sections?: readonly PrintSection[];
}

export interface PrintEntry {
  heading?: string;
  fields?: Pairs;
  lines?: readonly string[];
}

export interface PrintSection {
  title: string;
  entries: readonly PrintEntry[];
  /** Said when there are no entries. */
  empty?: string;
}

/** Chile's value added tax, which RAYEN adds to the price of the lines. */
const VAT = 0.19;

interface PricedLine {
  medication: ArticleName & { code: string };
  lotNumber: string;
  expirationDate: string;
  quantity: number;
  unitPrice: number;
}

const PRICED_COLUMNS = [
  'Artículo',
  'Código',
  'Lote',
  'Vencimiento',
  'Cantidad',
  'Precio unitario',
  'Total',
];

function priced(lines: readonly PricedLine[]) {
  const net = lines.reduce(
    (sum, { quantity, unitPrice }) => sum + quantity * unitPrice,
    0,
  );
  const tax = Math.round(net * VAT);
  return {
    columns: PRICED_COLUMNS,
    rows: lines.map((line) => [
      articleLabel(line.medication),
      line.medication.code,
      line.lotNumber,
      calendarDate(line.expirationDate),
      String(line.quantity),
      formatPesos(line.unitPrice),
      formatPesos(line.quantity * line.unitPrice),
    ]),
    totals: [
      ['Precio neto', formatPesos(net)],
      ['IVA (19%)', formatPesos(tax)],
      ['Precio total', formatPesos(net + tax)],
    ] as const,
  };
}

const units = (lines: readonly { quantity: number }[]): Pairs => [
  [
    'Total de unidades',
    String(lines.reduce((sum, line) => sum + line.quantity, 0)),
  ],
];

export function receptionDocument(reception: Reception): PrintDocument {
  const { originRut } = reception;
  return {
    title: 'Recepción de artículos',
    fields: [
      ['Correlativo', String(reception.number)],
      ['Fecha de recepción', formatDateTime(reception.createdAt)],
      ['Tipo de origen', optionLabel(ORIGIN_TYPES, reception.originType)],
      [
        'Origen',
        originRut
          ? `${reception.originName} (${originRut})`
          : reception.originName,
      ],
      ['Bodega', reception.warehouse.name],
      ['Responsable', reception.receivedBy?.username ?? '—'],
      [
        'Tipo de documento',
        optionLabel(DOCUMENT_TYPES, reception.documentType),
      ],
      ['Número de documento', reception.documentNumber ?? '—'],
      ['Motivo', optionLabel(RECEPTION_REASONS, reception.reason)],
    ],
    ...priced(reception.lines),
  };
}

export function movementDocument(movement: Movement): PrintDocument {
  const { annulment, reason, note } = movement;
  const fields: [string, string][] = [
    ['Correlativo', String(movement.number)],
    ['Fecha del movimiento', formatDateTime(movement.createdAt)],
    ['Tipo de movimiento', optionLabel(MOVEMENT_TYPES, movement.type)],
  ];
  if (reason)
    fields.push(['Motivo', optionLabel(reasonsOf(movement.type), reason)]);
  if (note) fields.push(['Observación', note]);
  fields.push(
    ['Bodega de origen', movement.origin.name],
    ['Destino', movementDestination(movement)],
    ['Responsable', movement.recordedBy?.username ?? '—'],
  );
  if (annulment)
    fields.push([
      'Anulación',
      `${formatDateTime(annulment.createdAt)} · ${annulment.reason}`,
    ]);
  return {
    title: 'Movimiento de artículos',
    ...(annulment ? { mark: 'ANULADO' } : {}),
    fields,
    columns: ['Artículo', 'Código', 'Lote', 'Vencimiento', 'Cantidad'],
    rows: movement.lines.map((line) => [
      articleLabel(line.medication),
      line.medication.code,
      line.lotNumber,
      calendarDate(line.expirationDate),
      String(line.quantity),
    ]),
    totals: units(movement.lines),
  };
}

const ORDER_MARKS: Partial<Record<OrderStatus, string>> = {
  NEW: 'NO ENVIADA',
  ANNULLED: 'ANULADA',
  REJECTED: 'RECHAZADA',
};

/** The request pharmacy sends to the central warehouse. */
export function orderRequestDocument(order: Order): PrintDocument {
  const mark = ORDER_MARKS[order.status];
  const { annulmentReason, annulmentNote, rejectionReason } = order;
  const voidedBy: [string, string][] = [];
  if (annulmentReason)
    voidedBy.push([
      'Motivo de anulación',
      [optionLabel(ORDER_ANNULMENT_REASONS, annulmentReason), annulmentNote]
        .filter(Boolean)
        .join(' · '),
    ]);
  if (rejectionReason) voidedBy.push(['Motivo del rechazo', rejectionReason]);
  return {
    title: 'Solicitud de pedido',
    ...(mark ? { mark } : {}),
    fields: [
      ['Correlativo', String(order.number)],
      ['Fecha', formatDateTime(order.createdAt)],
      ['Razón', optionLabel(ORDER_REASONS, order.reason)],
      ['Prioridad', optionLabel(ORDER_PRIORITIES, order.priority)],
      ['Bodega', order.warehouse.name],
      ['Tipo de artículo', articleKindLabel(order.articleKind)],
      ['Estado', optionLabel(ORDER_STATUSES, order.status)],
      ['Responsable', order.createdBy.username],
      ['Observación', order.note ?? '—'],
      ...voidedBy,
    ],
    columns: ['Artículo', 'Código', 'Cantidad solicitada'],
    rows: order.lines.map((line) => [
      articleLabel(line.medication),
      line.medication.code,
      String(line.quantity),
    ]),
    totals: units(order.lines),
  };
}

/** What the central warehouse sent; only of a dispatched order. */
export function dispatchGuideDocument(order: Order): PrintDocument {
  const fields: [string, string][] = [
    ['Pedido', `N.º ${order.number}`],
    ['Origen', 'Bodega Central'],
    ['Destino', order.warehouse.name],
    ['Fecha de despacho', formatDateTime(order.dispatchedAt ?? '')],
    ['Responsable del despacho', order.dispatchedBy?.username ?? '—'],
  ];
  if (order.reception)
    fields.push(['Recepción', `N.º ${order.reception.number}`]);
  return {
    title: 'Guía de despacho',
    fields,
    ...priced(order.dispatchLines),
  };
}

type PrintedPatient = Pick<QueuedPatient, 'firstName' | 'lastName'> &
  Parameters<typeof patientIdentification>[0];

export const forPatient = (patient: PrintedPatient): [string, string][] => [
  ['Paciente', `${patient.lastName}, ${patient.firstName}`],
  ['Identificación', patientIdentification(patient)],
];

/** Said on paper of one that is no longer to be delivered. */
function voided({ state, status }: Pick<Prescription, 'state' | 'status'>) {
  if (state === 'EXPIRED') return { mark: 'CADUCADA' };
  if (status === 'CANCELLED') return { mark: 'ANULADA' };
  if (status === 'REJECTED') return { mark: 'RECHAZADA' };
  if (status === 'CLOSED') return { mark: 'CERRADA' };
  return {};
}

export function voucherDocument(
  prescription: Prescription,
  patient: PrintedPatient,
): PrintDocument {
  const fields: [string, string][] = [
    ...forPatient(patient),
    ['Fecha', prescriptionDate(prescription)],
    ['Estado', prescriptionStatusLabel(prescription)],
  ];
  const type = prescriptionTypeLine(prescription);
  if (type) fields.push(['Tipo', type]);
  for (const line of paperLines(prescription)) fields.push(['Registro', line]);
  if (prescription.closureReason)
    fields.push(['Motivo', prescription.closureReason]);
  return {
    title: `${prescription.external ? 'Receta externa' : 'Receta'} N.º ${prescription.number}`,
    ...voided(prescription),
    fields,
    columns: ['Artículo', 'Cantidad', 'Indicación'],
    rows: prescription.items.map((item) => [
      articleLabel(item.medication),
      String(item.quantity),
      [posologyLine(item), deliveryLine(item.deliveryQuantity)]
        .filter(Boolean)
        .join(' · ') || '—',
    ]),
  };
}

/** Who took a delivery away, or who brought it home. */
function takenBy({ recipient, homeDelivery, pickedUpByPatient }: Dispatch) {
  const taken: [string, string][] = [];
  if (pickedUpByPatient) taken.push(['Retiró', 'El mismo paciente']);
  if (recipient)
    taken.push([
      'Retiró',
      `${recipient.name} · RUN ${recipient.rut} · ${recipient.relationship}`,
    ]);
  if (homeDelivery)
    taken.push([
      'Entrega a domicilio',
      `${homeDelivery.responsible} · ${formatDateTime(homeDelivery.at)}`,
    ]);
  return taken.length
    ? taken
    : [['Retiró', 'Sin registrar'] as [string, string]];
}

/** One delivery of a prescription, to sign when it is handed over. */
export function dispatchDocument(
  prescription: Prescription,
  patient: PrintedPatient,
  dispatch: Dispatch,
): PrintDocument {
  const { reversal, warehouse, dispensedBy, nextDispatchDate } = dispatch;
  const items = new Map(prescription.items.map((item) => [item.id, item]));
  const name = (itemId: string) => {
    const item = items.get(itemId);
    return item ? articleLabel(item.medication) : '—';
  };
  const fields: [string, string][] = [
    ...forPatient(patient),
    ['Fecha de la receta', prescriptionDate(prescription)],
    ['Fecha del despacho', formatDateTime(dispatch.dispensedAt)],
    ['Bodega', warehouse?.name ?? 'Sin registrar'],
    ['Entregado por', dispensedBy?.username ?? 'Sin registrar'],
    ...takenBy(dispatch),
  ];
  if (reversal)
    fields.push([
      'Deshecho',
      `${formatDateTime(reversal.createdAt)} por ${reversal.reversedBy.username}. Motivo: ${reversal.reason}`,
    ]);
  const pending: [string, string][] = dispatch.shortages.map(
    ({ itemId, reason }) => [
      `No entregado: ${name(itemId)}`,
      optionLabel(SHORTAGE_REASONS, reason),
    ],
  );
  // An undone delivery set no date that still stands.
  if (nextDispatchDate && !reversal)
    pending.push(['Próximo despacho', formatDay(nextDispatchDate)]);
  return {
    title: `Despacho de receta N.º ${prescription.number}`,
    ...(reversal ? { mark: 'DESHECHO' } : {}),
    fields,
    columns: [
      'Artículo',
      'Lote',
      'Vencimiento',
      'Cantidad entregada',
      'Indicación',
    ],
    rows: dispatch.lines.map((line) => {
      const item = items.get(line.itemId);
      return [
        name(line.itemId),
        line.lotNumber,
        formatDay(line.expirationDate),
        String(line.quantity),
        (item && posologyLine(item)) || '—',
      ];
    }),
    unbroken: [1, 2],
    totals: pending,
    signatures: ['Quien entrega', 'Quien recibe'],
  };
}

/** One label per chosen item, to stick on what is handed over. */
export function labelDocuments(
  prescription: Prescription,
  patient: PrintedPatient,
  itemIds: readonly string[],
): PrintDocument[] {
  return prescription.items
    .filter((item) => itemIds.includes(item.id))
    .map((item) => {
      const fields: [string, string][] = [
        ...forPatient(patient),
        [
          'Receta',
          `N.º ${prescription.number} · ${prescriptionDate(prescription)}`,
        ],
        ['Cantidad', String(item.quantity)],
        ['Indicación', posologyLine(item) ?? '—'],
      ];
      const delivery = deliveryLine(item.deliveryQuantity);
      if (delivery) fields.push(['Entrega', delivery]);
      return {
        title: articleLabel(item.medication),
        ...voided(prescription),
        fields,
        columns: [],
        rows: [],
      };
    });
}
