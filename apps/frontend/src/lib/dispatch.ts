import { chileDay, instantAt } from './agenda.ts';
import type { Diagnosis } from './diagnoses.ts';
import {
  ApiError,
  SubmissionUnconfirmedError,
  type Page,
} from './api-client.ts';
import { searchableDay, submissionOutcome } from './movements.ts';
import {
  formatDateTime,
  formatDay,
  patientDetailPath,
  patientIdFromSearch,
} from './patient-record.ts';
import type { Patient } from './patients.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';
import {
  isOpenPrescription,
  type Prescription,
  type PrescriptionState,
} from './prescriptions.ts';

export type ShortageReason =
  'OUT_OF_STOCK' | 'PATIENT_REFUSES' | 'PATIENT_HAS_TREATMENT';

export interface QueuedPatient {
  id: string;
  identificationType: 'RUN' | 'NEWBORN_NO_RUN' | 'FOREIGN_NO_RUN';
  rut: string | null;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  status: 'ACTIVE' | 'PASSIVE';
}

export interface QueuedPrescription extends Prescription {
  patient: QueuedPatient;
}

/** Who takes a dispatch. */
export type Taker = 'PATIENT' | 'THIRD_PARTY' | 'HOME';

/** A delivery already made; one made item by item has no warehouse. */
export interface Dispatch {
  id: string;
  dispensedAt: string;
  dispensedBy: { id: string; username: string } | null;
  warehouse: { id: string; code: string; name: string } | null;
  recipient: Receiver | null;
  homeDelivery: HomeDelivery | null;
  /** Null when it was not said: only the older ones, or one taken otherwise. */
  pickedUpByPatient: true | null;
  /** The next date pharmacy chose with it, if it chose one. */
  nextDispatchDate: string | null;
  /** Null while it stands. */
  reversal: {
    reason: string;
    createdAt: string;
    reversedBy: { id: string; username: string };
  } | null;
  lines: {
    itemId: string;
    batchId: string;
    quantity: number;
    lotNumber: string;
    expirationDate: string;
  }[];
  shortages: { itemId: string; reason: ShortageReason }[];
}

export interface PrescriptionDetail extends QueuedPrescription {
  /** Only one opened carries a foreigner's document. */
  patient: QueuedPatient &
    Pick<Patient, 'foreignDocumentNumber' | 'foreignDocumentCountry'>;
  dispatches: Dispatch[];
  /** The encounter it names, with its principal diagnosis. */
  encounter: {
    id: string;
    date: string;
    diagnosis: Diagnosis | null;
  } | null;
}

export interface OptionLot {
  batchId: string;
  warehouseId: string;
  lotNumber: string;
  expirationDate: string;
  stock: number;
}

export interface OptionItem {
  itemId: string;
  pendingQuantity: number;
  /** What can be delivered today: less than what is pending by periods. */
  dueQuantity: number;
  deliverableByWarehouse: { warehouseId: string; quantity: number }[];
  lots: OptionLot[];
}

/** What GET /prescriptions/:id/dispatch-options answers. */
export interface DispatchOptions {
  warehouses: { id: string; code: string; name: string }[];
  items: OptionItem[];
  /** Null when nothing is delivered by periods. */
  nextDispatch: {
    /** What a dispatch made now would set; null past the validity. */
    date: string | null;
    from: string;
    to: string | null;
    /** The days of those pharmacy does not deliver. */
    closed: { day: string; reason: string }[];
  } | null;
}

export interface Receiver {
  rut: string;
  name: string;
  relationship: string;
}

export interface HomeDelivery {
  responsible: string;
  at: string;
}

export interface DispatchDraft {
  warehouseId: string;
  /** Units typed per lot. */
  quantities: Record<string, string>;
  /** Per item delivered short. */
  reasons: Record<string, ShortageReason | ''>;
  taker: Taker;
  recipient: Receiver;
  /** `at` as a datetime field writes it, on the Chile clock. */
  home: HomeDelivery;
  /** The next date as the field holds it; null follows the calculated one. */
  nextDispatchDate: string | null;
}

export interface DispatchInput {
  warehouseId: string;
  items: {
    itemId: string;
    lots: { batchId: string; quantity: number }[];
    reason?: ShortageReason;
  }[];
  recipient?: Receiver;
  homeDelivery?: HomeDelivery;
  pickedUpByPatient?: true;
  nextDispatchDate?: string;
}

export const PRESCRIPTION_STATES: readonly (readonly [
  PrescriptionState,
  string,
])[] = [
  ['TO_DISPATCH', 'Por despachar'],
  ['PARTIAL', 'Pendiente'],
  ['DISPENSED', 'Despachada'],
  ['CANCELLED', 'Anulada'],
  ['REJECTED', 'Rechazada'],
  ['CLOSED', 'Cerrada'],
  ['EXPIRED', 'Caducada'],
];

export const prescriptionStateLabel = (state: string) =>
  // No filter of the queue: one is only opened from its own address.
  state === 'EXTERNAL'
    ? 'Externa'
    : (PRESCRIPTION_STATES.find(([key]) => key === state)?.[1] ?? state);

export const SHORTAGE_REASONS: readonly (readonly [ShortageReason, string])[] =
  [
    ['OUT_OF_STOCK', 'Sin Stock'],
    ['PATIENT_REFUSES', 'Paciente rechaza fármacos'],
    ['PATIENT_HAS_TREATMENT', 'Paciente aún posee tratamiento'],
  ];

export const PRESCRIPTIONS_PATH = '/prescriptions';

export const prescriptionPath = (id: string) =>
  `${PRESCRIPTIONS_PATH}/${encodeURIComponent(id)}`;

export const dispatchOptionsPath = (id: string) =>
  `${prescriptionPath(id)}/dispatch-options`;

const ownedPrescriptionPath = (patientId: string, id: string) =>
  `${patientDetailPath(patientId)}/prescriptions/${encodeURIComponent(id)}`;

export const dispatchPath = (patientId: string, id: string) =>
  `${ownedPrescriptionPath(patientId, id)}/dispatches`;

export const reversalPath = (
  patientId: string,
  id: string,
  dispatchId: string,
) =>
  `${dispatchPath(patientId, id)}/${encodeURIComponent(dispatchId)}/reversal`;

export const closurePath = (patientId: string, id: string, kind: ClosureKind) =>
  `${ownedPrescriptionPath(patientId, id)}/${kind}`;

/** The screen of one prescription of the queue. */
export const dispatchHref = (id: string) =>
  `/app/pharmacy?view=dispatch&prescription=${encodeURIComponent(id)}`;

/** Every id of the API is a UUID, a prescription's too. */
export const prescriptionIdFromSearch = patientIdFromSearch;

export interface QueueFilters {
  patientId: string;
  number: string;
  medicationId: string;
  state: PrescriptionState | '';
  /** Calendar days, YYYY-MM-DD, or empty. */
  from: string;
  to: string;
}

export const emptyQueueFilters = (): QueueFilters => ({
  patientId: '',
  number: '',
  medicationId: '',
  state: '',
  from: '',
  to: '',
});

const MAX_NUMBER = 2_147_483_647;

/** Whether the API takes what is written in a filter. */
function searchable(name: string, value: string): boolean {
  if (name === 'from' || name === 'to') return searchableDay(value);
  if (name !== 'number') return true;
  const number = Number(value);
  return /^\d+$/.test(value) && number >= 1 && number <= MAX_NUMBER;
}

/** The filters written but not searched, by their names on screen. */
export const ignoredQueueFilters = (filters: QueueFilters): string[] =>
  (
    [
      ['number', 'N.º'],
      ['from', 'Desde'],
      ['to', 'Hasta'],
    ] as const
  )
    .filter(([name]) => {
      const value = filters[name].trim();
      return value !== '' && !searchable(name, value);
    })
    .map(([, label]) => label);

export function queuePath(filters: QueueFilters, page: number): string {
  const query = new globalThis.URLSearchParams({ page: String(page) });
  for (const [name, raw] of Object.entries(filters)) {
    const value = raw.trim();
    if (value && searchable(name, value)) query.set(name, value);
  }
  return `${PRESCRIPTIONS_PATH}?${query.toString()}`;
}

/** The queue carries no foreign document number. */
export function queueIdentification({
  identificationType,
  rut,
}: Pick<QueuedPatient, 'identificationType' | 'rut'>): string {
  if (identificationType === 'NEWBORN_NO_RUN') return 'Recién nacido sin RUN';
  if (identificationType === 'FOREIGN_NO_RUN') return 'Extranjero sin RUN';
  return `RUT ${rut}`;
}

/**
 * Why nothing of an open prescription can be dispensed today, which happens to
 * one delivered by periods; null when something can.
 */
export function nothingDue({
  items,
  nextDispatchDate,
}: {
  items: readonly { dueQuantity: number }[];
  nextDispatchDate: string | null;
}): string | null {
  if (items.some((item) => item.dueQuantity > 0)) return null;
  return nextDispatchDate
    ? `Nada que entregar hasta el ${formatDay(nextDispatchDate)}.`
    : 'No quedan entregas dentro de la vigencia.';
}

/** Why a next date outside the days pharmacy may choose is refused. */
export const nextDateRefusal = ({
  from,
  to,
}: {
  from: string;
  to: string | null;
}) =>
  to === null
    ? `El próximo despacho es desde el ${formatDay(from)}.`
    : `El próximo despacho va del ${formatDay(from)} al ${formatDay(to)}.`;

export const lotsIn = (item: OptionItem, warehouseId: string) =>
  item.lots.filter((lot) => lot.warehouseId === warehouseId);

export const deliverableIn = (item: OptionItem, warehouseId: string) =>
  item.deliverableByWarehouse.find((entry) => entry.warehouseId === warehouseId)
    ?.quantity ?? 0;

export const emptyDispatchDraft = (): DispatchDraft => ({
  warehouseId: '',
  quantities: {},
  reasons: {},
  taker: 'PATIENT',
  recipient: { rut: '', name: '', relationship: '' },
  home: { responsible: '', at: '' },
  nextDispatchDate: null,
});

/** A warehouse, with the lots that expire first filled up to what it can give. */
export function draftFor(
  options: DispatchOptions,
  warehouseId: string,
): DispatchDraft {
  const quantities: Record<string, string> = {};
  for (const item of options.items) {
    let left = deliverableIn(item, warehouseId);
    for (const lot of lotsIn(item, warehouseId)) {
      const units = Math.min(lot.stock, left);
      if (units > 0) quantities[lot.batchId] = String(units);
      left -= units;
    }
  }
  return { ...emptyDispatchDraft(), warehouseId, quantities };
}

/** The only warehouse that can deliver something, if there is just one. */
export function suggestedWarehouse({
  warehouses,
  items,
}: DispatchOptions): string {
  const able = warehouses.filter(({ id }) =>
    items.some((item) => deliverableIn(item, id) > 0),
  );
  return able.length === 1 ? able[0].id : '';
}

/** An instant as a datetime field writes it, on the Chile clock. */
function writtenTime(instant: string): string {
  const [day, time] = formatDateTime(instant).split(' ');
  return `${day.split('-').reverse().join('-')}T${time}`;
}

/**
 * What an undone dispatch delivered, to correct it: what is no longer offered
 * is left out.
 */
export function draftAgain(
  options: DispatchOptions,
  dispatch: Dispatch,
): DispatchDraft {
  const { recipient, homeDelivery, nextDispatchDate } = dispatch;
  const warehouseId =
    options.warehouses.find(({ id }) => id === dispatch.warehouse?.id)?.id ??
    suggestedWarehouse(options);
  const offered = new Set(
    options.items.flatMap((item) =>
      lotsIn(item, warehouseId).map(({ batchId }) => batchId),
    ),
  );
  const { nextDispatch } = options;
  const draft = emptyDispatchDraft();
  return {
    warehouseId,
    quantities: Object.fromEntries(
      dispatch.lines
        .filter(({ batchId }) => offered.has(batchId))
        .map(({ batchId, quantity }) => [batchId, String(quantity)]),
    ),
    reasons: Object.fromEntries(
      dispatch.shortages.map(({ itemId, reason }) => [itemId, reason]),
    ),
    taker: homeDelivery ? 'HOME' : recipient ? 'THIRD_PARTY' : 'PATIENT',
    recipient: recipient ?? draft.recipient,
    home: homeDelivery
      ? {
          responsible: homeDelivery.responsible,
          at: writtenTime(homeDelivery.at),
        }
      : draft.home,
    nextDispatchDate:
      nextDispatch &&
      nextDispatchDate &&
      nextDispatchDate !== nextDispatch.date &&
      nextDispatchDate >= nextDispatch.from &&
      (nextDispatch.to === null || nextDispatchDate <= nextDispatch.to)
        ? nextDispatchDate
        : null,
  };
}

/** The units typed for an item in the warehouse chosen. */
export const typedUnits = (
  { warehouseId, quantities }: DispatchDraft,
  item: OptionItem,
) =>
  lotsIn(item, warehouseId).reduce((total, lot) => {
    const text = (quantities[lot.batchId] ?? '').trim();
    return total + (/^\d+$/.test(text) ? Number(text) : 0);
  }, 0);

export const unitsText = (count: number) =>
  `${count} ${count === 1 ? 'unidad' : 'unidades'}`;

/** A lot as it is written, with the day it expires. */
export const lotText = ({
  lotNumber,
  expirationDate,
}: {
  lotNumber: string;
  expirationDate: string;
}) => `Lote ${lotNumber} · vence ${formatDay(expirationDate)}`;

/** A day and time as a datetime field writes them. */
const WRITTEN_TIME = /^([12]\d{3}-\d{2}-\d{2})T(\d{2}):(\d{2})$/;

/** The body to send, without its event, or the first thing to correct. */
export function dispatchInput(
  draft: DispatchDraft,
  options: DispatchOptions,
  names: Readonly<Record<string, string>>,
): { ok: true; input: DispatchInput } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const { warehouseId } = draft;
  if (!warehouseId) return fail('Elige la bodega.');

  const items: DispatchInput['items'] = [];
  for (const item of options.items) {
    if (item.dueQuantity <= 0) continue;
    const name = names[item.itemId] ?? 'Artículo';
    const lots: { batchId: string; quantity: number }[] = [];
    for (const lot of lotsIn(item, warehouseId)) {
      const text = (draft.quantities[lot.batchId] ?? '').trim();
      if (text && !/^\d+$/.test(text))
        return fail(`${name}: la cantidad es un número entero.`);
      const quantity = Number(text);
      if (quantity > lot.stock)
        return fail(
          `${name}: el lote ${lot.lotNumber} tiene ${unitsText(lot.stock)}.`,
        );
      if (quantity > 0) lots.push({ batchId: lot.batchId, quantity });
    }
    const total = lots.reduce((sum, lot) => sum + lot.quantity, 0);
    const deliverable = deliverableIn(item, warehouseId);
    if (total > deliverable)
      return fail(
        `${name}: se pueden entregar hasta ${unitsText(deliverable)}.`,
      );
    const short = total < item.dueQuantity;
    const reason = draft.reasons[item.itemId];
    if (short && !reason)
      return fail(`${name}: elige el motivo de la entrega incompleta.`);
    items.push({
      itemId: item.itemId,
      lots,
      ...(short && reason ? { reason } : {}),
    });
  }
  if (items.every((item) => item.lots.length === 0))
    return fail(
      options.nextDispatch
        ? // Closing it would also end the deliveries to come.
          'Entrega al menos una unidad. Si hoy no hay nada que entregar, vuelve más adelante: cerrar la receta termina las entregas que faltan.'
        : 'Entrega al menos una unidad. Si no hay nada que entregar, rechaza o cierra la receta.',
    );

  const input: DispatchInput = { warehouseId, items };
  if (draft.taker === 'PATIENT') input.pickedUpByPatient = true;
  if (draft.taker === 'THIRD_PARTY') {
    const rut = draft.recipient.rut.trim();
    const name = draft.recipient.name.trim();
    const relationship = draft.recipient.relationship.trim();
    if (!rut || !name || !relationship)
      return fail(
        'Completa el RUN, el nombre y el parentesco de quien retira.',
      );
    input.recipient = { rut, name, relationship };
  }
  if (draft.taker === 'HOME') {
    const responsible = draft.home.responsible.trim();
    if (!responsible || !draft.home.at)
      return fail(
        'Completa quién entrega y la fecha y hora de la entrega a domicilio.',
      );
    const written = WRITTEN_TIME.exec(draft.home.at);
    if (!written)
      return fail('La fecha de la entrega a domicilio no es válida.');
    input.homeDelivery = {
      responsible,
      at: instantAt(
        written[1],
        Number(written[2]),
        Number(written[3]),
      ).toISOString(),
    };
  }
  // Only what was written: the calculated date is the API's to set. Empty is
  // how the field starts when no date can be calculated.
  const { nextDispatch } = options;
  const date = draft.nextDispatchDate;
  const written =
    date !== null && !(date === '' && nextDispatch?.date === null);
  if (written && nextDispatch) {
    const { from, to } = nextDispatch;
    if (!searchableDay(date) || date < from || (to !== null && date > to))
      return fail(nextDateRefusal(nextDispatch));
    input.nextDispatchDate = date;
  }
  return { ok: true, input };
}

/**
 * What a failed send says about the dispatch. While another send of the
 * prescription is in progress, what the first one did is not known.
 */
export const dispatchOutcome = (error: unknown) =>
  error instanceof ApiError && error.code === 'DISPENSING_IN_PROGRESS'
    ? 'unchanged'
    : submissionOutcome(error);

export const UNCONFIRMED_DISPATCH =
  'No se pudo confirmar si el despacho quedó registrado. Confírmalo de nuevo sin salir de esta vista: no se entregará dos veces.';

const DISPATCH_REFUSALS: Record<string, string> = {
  LOT_NOT_AVAILABLE:
    'Un lote ya no está disponible en esa bodega. Revisa las cantidades.',
  INSUFFICIENT_STOCK:
    'Un lote tiene menos unidades que las pedidas. Revisa las cantidades.',
  STOCK_RESERVED: 'Ese stock está reservado para otras recetas.',
  DISPENSING_EXCEEDS_PENDING: 'La cantidad supera lo que corresponde entregar.',
  DISPENSING_NOT_DUE:
    'Aún no corresponde entregar: espera la fecha del próximo despacho.',
  DISPENSING_REASON_REQUIRED: 'Falta el motivo de una entrega incompleta.',
  DISPENSING_REASON_NOT_EXPECTED:
    'Hay un motivo en un artículo que se entrega completo.',
  WAREHOUSE_NOT_DISPENSING: 'Esa bodega ya no despacha.',
  WAREHOUSE_NOT_FOUND: 'No se encontró la bodega.',
  PRESCRIPTION_NOT_ISSUED: 'La receta ya no está emitida: no admite entregas.',
  PRESCRIPTION_EXPIRED: 'La receta caducó: no admite entregas.',
  DISPENSING_IN_PROGRESS:
    'Hay otra entrega en curso de esta receta. Inténtalo de nuevo.',
  DISPENSING_EVENT_MISMATCH:
    'Ya se registró otro despacho con este envío. Revisa los despachos anteriores.',
  DISPENSING_SERVICE_UNAVAILABLE:
    'El servicio de entregas no está disponible. Inténtalo más tarde.',
  PRESCRIPTION_NOT_FOUND: 'No se encontró la receta.',
  PATIENT_NOT_FOUND: 'No se encontró el paciente.',
};

/** What to tell the user when a dispatch is not registered. */
export function dispatchFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError && DISPATCH_REFUSALS[error.code])
    return DISPATCH_REFUSALS[error.code];
  if (error instanceof SubmissionUnconfirmedError) return UNCONFIRMED_DISPATCH;
  return 'No se pudo registrar el despacho. Inténtalo de nuevo.';
}

/**
 * The dispatch that can be undone: the latest that stands, listed the oldest
 * first, unless the prescription was ended or its patient is passive.
 */
export const reversibleDispatch = (
  { state, dispatches }: Pick<PrescriptionDetail, 'state' | 'dispatches'>,
  passive: boolean,
): Dispatch | undefined =>
  passive || !['PARTIAL', 'DISPENSED', 'EXPIRED'].includes(state)
    ? undefined
    : dispatches.findLast(({ reversal }) => !reversal);

/** Whether it can be delivered again once undone: not past its validity. */
export const canDeliverAgain = (
  { state, validUntil }: Pick<Prescription, 'state' | 'validUntil'>,
  now: Date,
): boolean =>
  state !== 'EXPIRED' && (validUntil === null || validUntil >= chileDay(now));

/** What an undoing leaves behind, told before it is confirmed. */
export const reversalOutcome = (deliverable: boolean): string =>
  deliverable
    ? 'Las unidades vuelven a sus lotes y la receta queda por despachar.'
    : 'Las unidades vuelven a sus lotes. La receta venció y no se puede volver a despachar.';

/** The reason of an undoing to send, or what to correct. */
export function reversalReason(
  text: string,
): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = text.trim();
  if (!reason) return { ok: false, error: 'Escribe el motivo.' };
  if (reason.length > MAX_CLOSURE_REASON)
    return {
      ok: false,
      error: `El motivo admite hasta ${MAX_CLOSURE_REASON} caracteres.`,
    };
  return { ok: true, reason };
}

const REVERSAL_REFUSALS: Record<string, string> = {
  DISPENSING_NOT_FOUND: 'No se encontró el despacho.',
  DISPENSING_ALREADY_REVERSED: 'Este despacho ya estaba deshecho.',
  DISPENSING_NOT_LATEST:
    'Hay un despacho más reciente: solo se puede deshacer el último.',
  DISPENSING_STOCK_LIMIT:
    'Un lote no admite recibir de vuelta tantas unidades.',
  DISPENSING_IN_PROGRESS:
    'Hay una entrega en curso de esta receta. Inténtalo de nuevo.',
  DISPENSING_SERVICE_UNAVAILABLE:
    'El servicio de entregas no está disponible. Inténtalo más tarde.',
  PRESCRIPTION_NOT_ISSUED:
    'La receta ya terminó: sus despachos no se pueden deshacer.',
  PRESCRIPTION_NOT_FOUND: 'No se encontró la receta.',
};

/** What to tell the user when a dispatch is not undone. */
export function reversalFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError && REVERSAL_REFUSALS[error.code])
    return REVERSAL_REFUSALS[error.code];
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el despacho quedó deshecho. Revisa los despachos anteriores antes de intentarlo de nuevo.';
  return 'No se pudo deshacer el despacho. Inténtalo de nuevo.';
}

export type ClosureKind = 'close' | 'reject';

const MIN_CLOSING_REASON = 20;
export const MAX_CLOSURE_REASON = 500;

/** The reason to send, or what to correct. */
export function closureReason(
  text: string,
  kind: ClosureKind,
): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = text.trim();
  const fail = (error: string) => ({ ok: false as const, error });
  if (kind === 'close' && reason.length < MIN_CLOSING_REASON)
    return fail(
      `El motivo de cierre tiene al menos ${MIN_CLOSING_REASON} caracteres.`,
    );
  if (!reason) return fail('Escribe el motivo del rechazo.');
  if (reason.length > MAX_CLOSURE_REASON)
    return fail(`El motivo admite hasta ${MAX_CLOSURE_REASON} caracteres.`);
  return { ok: true, reason };
}

export const canClose = (
  prescription: Pick<Prescription, 'state'>,
  passive: boolean,
) => isOpenPrescription(prescription) && !passive;

/** With deliveries it is closed instead. */
export const canReject = (
  prescription: Pick<Prescription, 'state'>,
  passive: boolean,
) => canClose(prescription, passive) && prescription.state === 'TO_DISPATCH';

/** What to tell the user when closing or rejecting fails. */
export function closureFailureMessage(
  error: unknown,
  kind: ClosureKind,
): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError) {
    if (error.code === 'PRESCRIPTION_HAS_DELIVERIES')
      return 'La receta ya tiene entregas: no se puede rechazar, pero sí cerrar.';
    if (error.code === 'PRESCRIPTION_NOT_ISSUED')
      return 'La receta ya no está emitida.';
    if (error.code === 'PRESCRIPTION_EXPIRED')
      return 'La receta caducó: ya no se puede cerrar ni rechazar.';
    if (error.code === 'PRESCRIPTION_NOT_FOUND')
      return 'No se encontró la receta.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return `No se pudo confirmar si la receta quedó ${kind === 'close' ? 'cerrada' : 'rechazada'}. Revisa su estado antes de intentarlo de nuevo.`;
  return `No se pudo ${kind === 'close' ? 'cerrar' : 'rechazar'} la receta. Inténtalo de nuevo.`;
}

/** The appointments still to come, the next one first. */
export const upcomingAppointments = <
  T extends { startTime: string; status: string },
>(
  appointments: readonly T[],
  now: Date,
): T[] =>
  appointments
    .filter(
      ({ startTime, status }) =>
        status !== 'CANCELLED' && Date.parse(startTime) > now.getTime(),
    )
    .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));

const SHOWN_APPOINTMENTS = 20;

/**
 * The nearest appointments still to come, and whether there are more. The API
 * lists the latest first, so pages are read until one reaches the past.
 */
export async function readUpcoming<
  T extends { startTime: string; status: string },
>(readPage: (page: number) => Promise<Page<T>>, now: Date) {
  const read: T[] = [];
  for (let page = 1; ; page += 1) {
    const { items, meta } = await readPage(page);
    read.push(...items);
    const oldest = items.at(-1);
    if (
      !oldest ||
      Date.parse(oldest.startTime) <= now.getTime() ||
      page * meta.pageSize >= meta.total
    )
      break;
  }
  const upcoming = upcomingAppointments(read, now);
  return {
    appointments: upcoming.slice(0, SHOWN_APPOINTMENTS),
    more: upcoming.length > SHOWN_APPOINTMENTS,
  };
}
