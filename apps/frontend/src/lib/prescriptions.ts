import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { patientDetailPath } from './patient-record.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';
import type { PageParams } from './query-keys.ts';

/** The limits of the API (docs/prescriptions.md). */
export const MAX_PRESCRIPTION_ITEMS = 10;
export const MAX_ITEM_QUANTITY = 1000;

export interface Medication {
  id: string;
  code: string;
  name: string;
  activePrinciple: string;
}

export type PrescriptionStatus =
  'ISSUED' | 'DISPENSED' | 'CANCELLED' | 'REJECTED' | 'CLOSED';

/** The status, with an issued one told apart by its deliveries. */
export type PrescriptionState =
  'TO_DISPATCH' | 'PARTIAL' | 'DISPENSED' | 'CANCELLED' | 'REJECTED' | 'CLOSED';

export interface Prescription {
  id: string;
  /** Correlative, given when it was written. */
  number: number;
  state: PrescriptionState;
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

export interface PrescriptionInput {
  encounterId: string;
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

export const dispensingPath = (
  patientId: string,
  prescriptionId: string,
  itemId: string,
) =>
  `${patientDetailPath(patientId)}/prescriptions/${encodeURIComponent(prescriptionId)}/items/${encodeURIComponent(itemId)}/dispensings`;

/** What can still be delivered of a line: nothing unless it is issued. */
export const pendingQuantity = (
  { status }: Pick<Prescription, 'status'>,
  {
    quantity,
    deliveredQuantity,
  }: { quantity: number; deliveredQuantity: number },
  passive: boolean,
) => (status === 'ISSUED' && !passive ? quantity - deliveredQuantity : 0);

export function deliveryQuantity(
  text: string,
  pending: number,
): { ok: true; quantity: number } | { ok: false; error: string } {
  const trimmed = text.trim();
  const quantity = Number(trimmed);
  return /^\d+$/.test(trimmed) && quantity >= 1 && quantity <= pending
    ? { ok: true, quantity }
    : {
        ok: false,
        error: `La cantidad es un número entero de 1 a ${pending}.`,
      };
}

/**
 * The event of a delivery. Sending the same quantity while the same units are
 * pending repeats it, so a delivery whose answer was lost is not made twice.
 */
export function deliveryEventId(
  sent: Map<string, string>,
  quantity: number,
  pending: number,
  create: () => string,
): string {
  const key = `${quantity}/${pending}`;
  const eventId = sent.get(key) ?? create();
  sent.set(key, eventId);
  return eventId;
}

const DISPENSE_REFUSALS: Record<string, string> = {
  INSUFFICIENT_STOCK: 'No hay stock suficiente para esa cantidad.',
  STOCK_RESERVED: 'Ese stock está reservado para otras recetas.',
  DISPENSING_EXCEEDS_PENDING: 'La cantidad supera lo pendiente de entregar.',
  PRESCRIPTION_NOT_ISSUED: 'La receta ya no está emitida: no admite entregas.',
  DISPENSING_IN_PROGRESS:
    'Hay otra entrega en curso de esta receta. Inténtalo de nuevo.',
  DISPENSING_SERVICE_UNAVAILABLE:
    'El servicio de entregas no está disponible. Inténtalo más tarde.',
  PRESCRIPTION_NOT_FOUND: 'No se encontró la receta.',
  PATIENT_NOT_FOUND: 'No se encontró el paciente.',
};

/** What to tell the user when a delivery fails. */
export function dispenseFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError && DISPENSE_REFUSALS[error.code])
    return DISPENSE_REFUSALS[error.code];
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si la entrega quedó registrada. Revisa la lista antes de intentarlo de nuevo.';
  return 'No se pudo registrar la entrega. Inténtalo de nuevo.';
}

/** A passive patient's record is frozen. */
export const canCancelPrescription = (
  { status }: Pick<Prescription, 'status'>,
  passive: boolean,
) => status === 'ISSUED' && !passive;

/** What to tell the user when cancelling fails. */
export function cancelPrescriptionFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError) {
    if (error.code === 'PRESCRIPTION_NOT_ISSUED')
      return 'La receta ya no está emitida: no se puede anular.';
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

export const prescriptionStatusLabel = (status: PrescriptionStatus) =>
  STATUS_LABELS[status] ?? status;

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
): PrescriptionResult {
  const fail = (error: string) => ({ ok: false as const, error });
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
  return { ok: true, input: { encounterId, items } };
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
