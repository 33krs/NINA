import { addDays, chileDay } from './agenda.ts';
import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { formatDay, patientDetailPath } from './patient-record.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';
import type { PageParams } from './query-keys.ts';

/** The limits of the API (docs/prescriptions.md). */
export const MAX_PRESCRIPTION_ITEMS = 10;
export const MAX_ITEM_QUANTITY = 1000;
export const MAX_VALIDITY_DAYS = 365;

export type PrescriptionType =
  | 'MORBIDITY'
  | 'MATERNAL'
  | 'DENTAL'
  | 'CHRONIC'
  | 'CONTROLLED'
  | 'RESPONSIBLE_PARENTHOOD';

/** RAYEN's types: a standard one is delivered at once, a split one over months. */
export const PRESCRIPTION_TYPE_GROUPS: readonly {
  group: string;
  validityDays: number;
  types: readonly (readonly [PrescriptionType, string])[];
}[] = [
  {
    group: 'Estándar',
    validityDays: 30,
    types: [
      ['MORBIDITY', 'Morbilidad'],
      ['MATERNAL', 'Maternal'],
      ['DENTAL', 'Odontológica'],
    ],
  },
  {
    group: 'Parcializada',
    validityDays: 180,
    types: [
      ['CHRONIC', 'Crónico'],
      ['CONTROLLED', 'Controlada'],
      ['RESPONSIBLE_PARENTHOOD', 'Paternidad Responsable'],
    ],
  },
];

const groupOf = (type: PrescriptionType) =>
  PRESCRIPTION_TYPE_GROUPS.find(({ types }) =>
    types.some(([key]) => key === type),
  )!;

/** The last day a prescription written `today` is valid, unless chosen. */
export const defaultValidUntil = (type: PrescriptionType, today: string) =>
  addDays(today, groupOf(type).validityDays);

export interface Medication {
  id: string;
  code: string;
  name: string;
  activePrinciple: string;
}

export type PrescriptionStatus =
  'ISSUED' | 'DISPENSED' | 'CANCELLED' | 'REJECTED' | 'CLOSED';

/** The status, with an issued one told apart by its deliveries and validity. */
export type PrescriptionState =
  | 'TO_DISPATCH'
  | 'PARTIAL'
  | 'DISPENSED'
  | 'CANCELLED'
  | 'REJECTED'
  | 'CLOSED'
  | 'EXPIRED';

export interface Prescription {
  id: string;
  /** Correlative, given when it was written. */
  number: number;
  state: PrescriptionState;
  /** Both null on a prescription written before types. */
  type: PrescriptionType | null;
  /** The last day, YYYY-MM-DD, it can be dispensed. */
  validUntil: string | null;
  /** Why pharmacy closed or rejected it. */
  closureReason: string | null;
  patientId: string;
  encounterId: string | null;
  date: string;
  status: PrescriptionStatus;
  items: {
    id: string;
    medicationId: string;
    quantity: number;
    reservedQuantity: number;
    deliveredQuantity: number;
    /** Still to be delivered and without stock reserved. */
    unreservedQuantity: number;
    medication: { code: string; name: string };
  }[];
}

/** One line of the form; the quantity is the text typed. */
export interface PrescriptionLine {
  medicationId: string;
  quantity: string;
}

/** The type chosen, and the last day as the date field holds it. */
export interface PrescriptionValidity {
  type: PrescriptionType;
  /**
   * Empty while the field is half typed. Putting a default back then would
   * overwrite what is being written.
   */
  validUntil: string;
}

/** What the form offers for a type: its last day counted from `today`. */
export const newPrescriptionValidity = (
  today: string,
  type: PrescriptionType = 'MORBIDITY',
): PrescriptionValidity => ({
  type,
  validUntil: defaultValidUntil(type, today),
});

export interface PrescriptionInput {
  encounterId: string;
  type: PrescriptionType;
  validUntil: string;
  items: { medicationId: string; quantity: number }[];
}

export const MEDICATIONS_PATH = '/medications';
export const DEPLETED_MEDICATIONS_PATH = '/medications/depleted';

export const patientPrescriptionsPath = (id: string, { page }: PageParams) => {
  const path = `${patientDetailPath(id)}/prescriptions`;
  return page === undefined ? path : `${path}?page=${page}`;
};

export const cancelPrescriptionPath = (patientId: string, id: string) =>
  `${patientDetailPath(patientId)}/prescriptions/${encodeURIComponent(id)}/cancel`;

/** Whether it still admits deliveries: issued and not expired. */
export const isOpenPrescription = ({ state }: Pick<Prescription, 'state'>) =>
  state === 'TO_DISPATCH' || state === 'PARTIAL';

/** What can still be delivered of a line: nothing unless it is open. */
export const pendingQuantity = (
  prescription: Pick<Prescription, 'state'>,
  {
    quantity,
    deliveredQuantity,
  }: { quantity: number; deliveredQuantity: number },
  passive: boolean,
) =>
  isOpenPrescription(prescription) && !passive
    ? quantity - deliveredQuantity
    : 0;

/** Whether pharmacy still has something to deliver of it. */
export const hasPendingDelivery = (
  prescription: {
    state: PrescriptionState;
    items: readonly { quantity: number; deliveredQuantity: number }[];
  },
  passive: boolean,
) =>
  prescription.items.some(
    (item) => pendingQuantity(prescription, item, passive) > 0,
  );

/** A passive patient's record is frozen. */
export const canCancelPrescription = (
  prescription: Pick<Prescription, 'state'>,
  passive: boolean,
) => isOpenPrescription(prescription) && !passive;

/** What to tell the user when cancelling fails. */
export function cancelPrescriptionFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError) {
    if (error.code === 'PRESCRIPTION_NOT_ISSUED')
      return 'La receta ya no está emitida: no se puede anular.';
    if (error.code === 'PRESCRIPTION_EXPIRED')
      return 'La receta caducó: no se puede anular.';
    if (error.code === 'PRESCRIPTION_NOT_FOUND')
      return 'No se encontró la receta.';
    if (error.code === 'PATIENT_NOT_FOUND')
      return 'No se encontró el paciente.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si la receta quedó anulada. Revisa la lista antes de intentarlo de nuevo.';
  return 'No se pudo anular la receta. Inténtalo de nuevo.';
}

export const emptyPrescriptionLine = (): PrescriptionLine => ({
  medicationId: '',
  quantity: '',
});

const STATUS_LABELS: Record<PrescriptionStatus, string> = {
  ISSUED: 'Emitida',
  DISPENSED: 'Dispensada',
  CANCELLED: 'Anulada',
  REJECTED: 'Rechazada',
  CLOSED: 'Cerrada',
};

export const prescriptionStatusLabel = ({
  status,
  state,
}: Pick<Prescription, 'status' | 'state'>) =>
  state === 'EXPIRED' ? 'Caducada' : (STATUS_LABELS[status] ?? status);

/** Its type and last day; null for one written before types. */
export function prescriptionTypeLine({
  type,
  validUntil,
}: Pick<Prescription, 'type' | 'validUntil'>): string | null {
  if (!type || !validUntil) return null;
  const [, label] = groupOf(type).types.find(([key]) => key === type)!;
  return `${label} · vigente hasta ${formatDay(validUntil)}`;
}

export const prescriptionItemLine = (item: Prescription['items'][number]) => {
  const units = item.quantity === 1 ? 'unidad' : 'unidades';
  const line = `${item.medication.name}: ${item.quantity} ${units}`;
  const notes = [
    item.deliveredQuantity > 0 && `entregadas: ${item.deliveredQuantity}`,
    item.unreservedQuantity > 0 &&
      `sin stock reservado: ${item.unreservedQuantity}`,
  ].filter(Boolean);
  return notes.length ? `${line} (${notes.join(', ')})` : line;
};

export type PrescriptionResult =
  { ok: true; input: PrescriptionInput } | { ok: false; error: string };

/** The body to send, or the first thing to correct. */
export function prescriptionInput(
  encounterId: string,
  lines: readonly PrescriptionLine[],
  validity?: PrescriptionValidity,
  today = chileDay(new Date()),
): PrescriptionResult {
  const fail = (error: string) => ({ ok: false as const, error });
  const { type, validUntil } = validity ?? newPrescriptionValidity(today);
  if (!validUntil) return fail('Escribe completa la fecha de «Vigente hasta».');
  if (validUntil < today || validUntil > addDays(today, MAX_VALIDITY_DAYS))
    return fail(
      `La vigencia va desde hoy hasta ${MAX_VALIDITY_DAYS} días más.`,
    );
  const items: PrescriptionInput['items'] = [];
  for (const [index, line] of lines.entries()) {
    const position = `Medicamento ${index + 1}`;
    if (!line.medicationId) return fail(`${position}: elige un medicamento.`);
    const text = line.quantity.trim();
    const quantity = Number(text);
    if (!/^\d+$/.test(text) || quantity < 1 || quantity > MAX_ITEM_QUANTITY)
      return fail(
        `${position}: la cantidad es un número entero de 1 a ${MAX_ITEM_QUANTITY}.`,
      );
    if (items.some((item) => item.medicationId === line.medicationId))
      return fail(`${position}: ese medicamento ya está en la receta.`);
    items.push({ medicationId: line.medicationId, quantity });
  }
  return {
    ok: true,
    input: { encounterId, type, validUntil, items },
  };
}

/** What to tell the user when prescribing fails. */
export function savePrescriptionFailureMessage(
  error: unknown,
  /** Names of the prescribed medications that are depleted, if known. */
  depleted: readonly string[] = [],
): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError) {
    if (error.code === 'ENCOUNTER_COMPLETED')
      return 'El encuentro está completado: ya no admite recetas.';
    if (error.code === 'ENCOUNTER_NOT_FOUND')
      return 'No se encontró el encuentro.';
    if (error.code === 'MEDICATION_DEPLETED' && depleted.length)
      return `Agotado: ${depleted.join(', ')}. Quítalo o reemplázalo.`;
    if (error.code === 'MEDICATION_DEPLETED')
      return 'Un medicamento de la receta está agotado: quítalo o reemplázalo.';
    if (error.code === 'PATIENT_NOT_FOUND')
      return 'No se encontró el paciente.';
    if (error.status === 400) return 'Revisa la receta e inténtalo de nuevo.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si la receta quedó guardada. Revisa la lista antes de intentarlo de nuevo.';
  return 'No se pudo guardar la receta. Inténtalo de nuevo.';
}
