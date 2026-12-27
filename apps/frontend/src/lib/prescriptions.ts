import { addDays, chileDay } from './agenda.ts';
import type { Diagnosis } from './diagnoses.ts';
import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { formatDay, patientDetailPath } from './patient-record.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';
import type { PageParams } from './query-keys.ts';
import { articleLabel, type ArticleName } from './pharmacy.ts';

/** The limits of the API (docs/prescriptions.md). */
export const MAX_PRESCRIPTION_ITEMS = 10;
export const MAX_ITEM_QUANTITY = 1000;
export const MAX_VALIDITY_DAYS = 365;
export const MAX_POSOLOGY_NUMBER = 1000;
export const MAX_INSTRUCTIONS = 500;

export type PosologyUnit = 'MINUTE' | 'HOUR' | 'DAY' | 'WEEK' | 'MONTH';
/** "Por" also takes RAYEN's "Vez": how many applications, with no "cada". */
export type DurationUnit = PosologyUnit | 'TIMES';

/** How a unit is said, and offered in the list. */
interface UnitWords {
  one: string;
  many: string;
  option: string;
}

const unit = (
  one: string,
  many: string,
  option: string,
  minutes: number,
): UnitWords & { minutes: number } => ({ one, many, option, minutes });

const UNITS: Record<PosologyUnit, ReturnType<typeof unit>> = {
  MINUTE: unit('minuto', 'minutos', 'minuto(s)', 1),
  HOUR: unit('hora', 'horas', 'hora(s)', 60),
  DAY: unit('día', 'días', 'día(s)', 24 * 60),
  WEEK: unit('semana', 'semanas', 'semana(s)', 7 * 24 * 60),
  MONTH: unit('mes', 'meses', 'mes(es)', 30 * 24 * 60),
};
const TIMES: UnitWords = { one: 'vez', many: 'veces', option: 'vez/veces' };

export const EVERY_UNITS = (Object.keys(UNITS) as PosologyUnit[]).map(
  (key) => [key, UNITS[key].option] as const,
);
export const DURATION_UNITS: readonly (readonly [DurationUnit, string])[] = [
  ...EVERY_UNITS,
  ['TIMES', TIMES.option],
];

/** As the API takes it: "vez" goes without "cada". */
export interface PosologyInput {
  dose: number;
  every?: number;
  everyUnit?: PosologyUnit;
  duration: number;
  durationUnit: DurationUnit;
}

/** As the API answers it: "cada" is null with "vez". */
export interface Posology {
  dose: number;
  every: number | null;
  everyUnit: PosologyUnit | null;
  duration: number;
  durationUnit: DurationUnit;
}

/** The units to hand over, computed as the API does (docs/prescriptions.md). */
export function posologyTotal({
  dose,
  every,
  everyUnit,
  duration,
  durationUnit,
}: PosologyInput): number {
  const doses =
    durationUnit === 'TIMES'
      ? duration
      : Math.ceil(
          (duration * UNITS[durationUnit].minutes) /
            (every! * UNITS[everyUnit!].minutes),
        );
  // In hundredths, so that 0.07 x 100 is 7 and not rounded up to 8.
  return Math.ceil((Math.round(dose * 100) * doses) / 100);
}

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

/** A split ("Parcializada") type is delivered by periods, the others at once. */
export const isSplitType = (type: PrescriptionType) =>
  groupOf(type).group === 'Parcializada';

/** What one delivery of a split prescription covers. */
export const DELIVERY_DAYS = 30;

/**
 * The units one delivery takes, computed as the API does; null when the item is
 * delivered whole: it has no length of time, or it fits in one delivery.
 */
export function deliveryUnits(
  posology: PosologyInput,
  total: number,
): number | null {
  if (posology.durationUnit === 'TIMES') return null;
  const units = posologyTotal({
    ...posology,
    duration: DELIVERY_DAYS,
    durationUnit: 'DAY',
  });
  return units < total ? units : null;
}

export const deliveryLine = (units: number | null): string | null =>
  units === null
    ? null
    : `${units === 1 ? 'Se entrega 1 unidad' : `Se entregan ${units} unidades`} cada ${DELIVERY_DAYS} días`;

export const nextDispatchLine = ({
  nextDispatchDate,
}: {
  nextDispatchDate: string | null;
}): string | null =>
  nextDispatchDate ? `Próximo despacho: ${formatDay(nextDispatchDate)}` : null;

/** The last day a prescription written `today` is valid, unless chosen. */
export const defaultValidUntil = (type: PrescriptionType, today: string) =>
  addDays(today, groupOf(type).validityDays);

export interface Medication extends ArticleName {
  id: string;
  code: string;
  activePrinciple: string;
  /** Said by the prescribing catalog, not by the depleted list. */
  renalPrecaution?: boolean;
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
  | 'EXPIRED'
  /** An external one still in force; pharmacy never lists it. */
  | 'EXTERNAL';

export interface Prescription {
  id: string;
  /** Correlative, given when it was written. */
  number: number;
  state: PrescriptionState;
  /** "Receta externa": the patient buys it outside. */
  external: boolean;
  /** "Con problemas renales": the patient, when it was written. */
  renalImpairment: boolean;
  /** Both null on a prescription written before types. */
  type: PrescriptionType | null;
  /** The last day, YYYY-MM-DD, it can be dispensed. */
  validUntil: string | null;
  /** When a delivery is still to come, the day it can be made. */
  nextDispatchDate: string | null;
  /** Why pharmacy closed or rejected it. */
  closureReason: string | null;
  patientId: string;
  encounterId: string | null;
  date: string;
  /** When pharmacy typed it from paper; null on one written in an encounter. */
  paperRegisteredAt: string | null;
  /** Its own, only on one typed from paper. */
  diagnosis: Diagnosis | null;
  /** Where one typed from paper comes from, when no encounter says so. */
  origin: string | null;
  status: PrescriptionStatus;
  items: {
    id: string;
    medicationId: string;
    quantity: number;
    /** Null on one prescribed by quantity alone. */
    posology: Posology | null;
    instructions: string | null;
    reservedQuantity: number;
    deliveredQuantity: number;
    /** Still to be delivered and without stock reserved. */
    unreservedQuantity: number;
    /** What a delivery takes; null on one delivered whole. */
    deliveryQuantity: number | null;
    /** What can be delivered today. */
    dueQuantity: number;
    medication: ArticleName & { code: string; renalPrecaution: boolean };
  }[];
}

/** One line of the form; the numbers are the text typed. */
export interface PrescriptionLine {
  medicationId: string;
  dose: string;
  every: string;
  everyUnit: PosologyUnit;
  duration: string;
  durationUnit: DurationUnit;
  /**
   * The units to hand over with "vez", as typed; null follows the total. Empty
   * stays empty, so a default never overwrites what is being written.
   */
  units: string | null;
  instructions: string;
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
  /** Both sent only when on. */
  external?: boolean;
  renalImpairment?: boolean;
  type: PrescriptionType;
  validUntil: string;
  items: {
    medicationId: string;
    posology: PosologyInput;
    /** Only with "vez", when the units to hand over were typed. */
    quantity?: number;
    instructions?: string;
  }[];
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

/**
 * The medications to take care with in a patient with renal problems, as a
 * sentence; null when there is nothing to warn of. It never stops anything.
 */
export function renalWarning(
  renalImpairment: boolean,
  medications: readonly (ArticleName & Pick<Medication, 'renalPrecaution'>)[],
): string | null {
  const names = medications
    .filter(({ renalPrecaution }) => renalPrecaution)
    .map(articleLabel);
  return renalImpairment && names.length
    ? `Precaución renal: ${names.join(', ')}.`
    : null;
}

/** A passive patient's record is frozen. */
export const canCancelPrescription = (
  prescription: Pick<Prescription, 'state'>,
  passive: boolean,
) =>
  (isOpenPrescription(prescription) || prescription.state === 'EXTERNAL') &&
  !passive;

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

/** "Cada" starts in hours and "por" in days, as in RAYEN. */
export const emptyPrescriptionLine = (): PrescriptionLine => ({
  medicationId: '',
  dose: '',
  every: '',
  everyUnit: 'HOUR',
  duration: '',
  durationUnit: 'DAY',
  units: null,
  instructions: '',
});

/** A whole number within the limits of "cada", "por" and units, or null. */
function count(text: string): number | null {
  const value = Number(text.trim());
  return /^\d+$/.test(text.trim()) && value >= 1 && value <= MAX_POSOLOGY_NUMBER
    ? value
    : null;
}

/** What a line says, or what is wrong with it. */
function linePosology({
  dose: typed,
  every: often,
  everyUnit,
  duration: long,
  durationUnit,
}: PrescriptionLine): PosologyInput | string {
  const text = typed.trim();
  const dose = Number(text.replace(',', '.'));
  if (
    !/^\d+([.,]\d{1,2})?$/.test(text) ||
    dose <= 0 ||
    dose > MAX_POSOLOGY_NUMBER
  )
    return `la dosis es un número de 0,01 a ${MAX_POSOLOGY_NUMBER}, con hasta dos decimales.`;
  const range = `es un número entero de 1 a ${MAX_POSOLOGY_NUMBER}.`;
  const every = count(often);
  if (durationUnit !== 'TIMES' && every === null) return `«Cada» ${range}`;
  const duration = count(long);
  if (duration === null) return `«Por» ${range}`;
  return durationUnit === 'TIMES'
    ? { dose, duration, durationUnit }
    : { dose, every: every!, everyUnit, duration, durationUnit };
}

/** The "total recetado" of a line, once it says enough. */
export function lineTotal(line: PrescriptionLine): number | null {
  const posology = linePosology(line);
  return typeof posology === 'string' ? null : posologyTotal(posology);
}

/** What each delivery of a line takes, once it says enough. */
export function lineDelivery(line: PrescriptionLine): number | null {
  const posology = linePosology(line);
  return typeof posology === 'string'
    ? null
    : deliveryUnits(posology, posologyTotal(posology));
}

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
}: Pick<Prescription, 'status' | 'state'>) => {
  if (state === 'EXPIRED') return 'Caducada';
  if (state === 'EXTERNAL') return 'Externa';
  return STATUS_LABELS[status] ?? status;
};

/** Its type and last day; null for one written before types. */
export function prescriptionTypeLine({
  type,
  validUntil,
}: Pick<Prescription, 'type' | 'validUntil'>): string | null {
  if (!type || !validUntil) return null;
  const [, label] = groupOf(type).types.find(([key]) => key === type)!;
  return `${label} · vigente hasta ${formatDay(validUntil)}`;
}

const plural = (value: number, { one, many }: UnitWords) =>
  `${value} ${value === 1 ? one : many}`;

/** How it is taken, in words; null when nothing was said. */
export function posologyLine({
  posology,
  instructions,
}: Pick<Prescription['items'][number], 'posology' | 'instructions'>):
  string | null {
  const said: string[] = [];
  if (posology) {
    const { dose, every, everyUnit, duration, durationUnit } = posology;
    const often =
      every && everyUnit ? ` cada ${plural(every, UNITS[everyUnit])}` : '';
    const long = plural(
      duration,
      durationUnit === 'TIMES' ? TIMES : UNITS[durationUnit],
    );
    said.push(`${String(dose).replace('.', ',')}${often} por ${long}`);
  }
  if (instructions) said.push(`Indicaciones: ${instructions}`);
  return said.length ? said.join(' · ') : null;
}

export const prescriptionItemLine = (item: Prescription['items'][number]) => {
  const units = item.quantity === 1 ? 'unidad' : 'unidades';
  const line = `${articleLabel(item.medication)}: ${item.quantity} ${units}`;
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
  const said = prescriptionItems(lines);
  if (!said.ok) return said;
  return {
    ok: true,
    input: { encounterId, type, validUntil, items: said.items },
  };
}

/** The items to send, or the first thing to correct in a line. */
export function prescriptionItems(
  lines: readonly PrescriptionLine[],
):
  | { ok: true; items: PrescriptionInput['items'] }
  | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const items: PrescriptionInput['items'] = [];
  for (const [index, line] of lines.entries()) {
    const position = `Medicamento ${index + 1}`;
    if (!line.medicationId) return fail(`${position}: elige un medicamento.`);
    const posology = linePosology(line);
    if (typeof posology === 'string') return fail(`${position}: ${posology}`);
    // With "vez" the units to hand over may be typed; a length of time gives
    // them.
    const typed = posology.durationUnit === 'TIMES' ? line.units : null;
    const quantity = typed === null ? null : count(typed);
    if (typed !== null && quantity === null)
      return fail(
        `${position}: «Unidades a entregar» es un número entero de 1 a ${MAX_ITEM_QUANTITY}.`,
      );
    if (quantity === null && posologyTotal(posology) > MAX_ITEM_QUANTITY)
      return fail(
        `${position}: el total recetado no puede pasar de ${MAX_ITEM_QUANTITY} unidades.`,
      );
    if (items.some((item) => item.medicationId === line.medicationId))
      return fail(`${position}: ese medicamento ya está en la receta.`);
    const instructions = line.instructions.trim();
    items.push({
      medicationId: line.medicationId,
      posology,
      ...(quantity === null ? {} : { quantity }),
      ...(instructions ? { instructions } : {}),
    });
  }
  return { ok: true, items };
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
