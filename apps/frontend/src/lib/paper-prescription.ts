import { articleLabel } from './pharmacy.ts';
import { addDays, chileDay } from './agenda.ts';
import { diagnosisLabel, type Diagnosis } from './diagnoses.ts';
import type { PrescriptionDetail } from './dispatch.ts';
import {
  formatDateTime,
  formatDay,
  patientDetailPath,
} from './patient-record.ts';
import {
  emptyPrescriptionLine,
  posologyTotal,
  prescriptionItems,
  MAX_VALIDITY_DAYS,
  type Medication,
  type Prescription,
  type PrescriptionInput,
  type PrescriptionLine,
  type PrescriptionValidity,
} from './prescriptions.ts';

/** The limits of the API (docs/prescriptions.md). */
export const MAX_PAPER_AGE_DAYS = 365;
export const MAX_ORIGIN = 200;

/** What one typed from paper says, besides what any prescription does. */
export interface PaperFields {
  /** Empty while the field is half typed. */
  date: string;
  diagnosis: Diagnosis | null;
  /** Whether an encounter of the system says where it comes from. */
  hasEncounter: boolean;
  encounterId: string;
  origin: string;
  /** "Con problemas renales". */
  renalImpairment: boolean;
}

export const emptyPaperFields = (today: string): PaperFields => ({
  date: today,
  diagnosis: null,
  hasEncounter: true,
  encounterId: '',
  origin: '',
  renalImpairment: false,
});

export type PaperPrescriptionInput = Omit<PrescriptionInput, 'encounterId'> & {
  date: string;
  /** One of the two. */
  diagnosisCode?: string;
  diagnosisText?: string;
  encounterId?: string;
  origin?: string;
};

export const paperPrescriptionPath = (patientId: string) =>
  `${patientDetailPath(patientId)}/prescriptions/paper`;

export type PaperPrescriptionResult =
  { ok: true; input: PaperPrescriptionInput } | { ok: false; error: string };

/** The body to send, or the first thing to correct. */
export function paperPrescriptionInput(
  {
    date,
    diagnosis,
    hasEncounter,
    encounterId,
    origin,
    renalImpairment,
  }: PaperFields,
  lines: readonly PrescriptionLine[],
  { type, validUntil }: PrescriptionValidity,
  today = chileDay(new Date()),
): PaperPrescriptionResult {
  const fail = (error: string) => ({ ok: false as const, error });
  if (!date) return fail('Escribe completa la fecha de la receta.');
  if (date > today || date < addDays(today, -MAX_PAPER_AGE_DAYS))
    return fail(
      `La fecha de la receta va desde hace ${MAX_PAPER_AGE_DAYS} días hasta hoy.`,
    );
  if (!diagnosis) return fail('Elige el diagnóstico.');
  const text = origin.trim();
  if (hasEncounter && !encounterId)
    return fail('Elige la atención de origen, o marca que no hay.');
  if (!hasEncounter && !text) return fail('Escribe el origen de la receta.');
  if (!validUntil) return fail('Escribe completa la fecha de «Vigente hasta».');
  if (validUntil < today)
    return fail(
      'La receta ya habría vencido: revisa su fecha o cambia «Vigente hasta».',
    );
  if (validUntil > addDays(date, MAX_VALIDITY_DAYS))
    return fail(
      `La vigencia llega hasta ${MAX_VALIDITY_DAYS} días después de la fecha de la receta.`,
    );
  const said = prescriptionItems(lines);
  if (!said.ok) return said;
  return {
    ok: true,
    input: {
      date,
      type,
      validUntil,
      ...(diagnosis.code === null
        ? { diagnosisText: diagnosis.name }
        : { diagnosisCode: diagnosis.code }),
      ...(hasEncounter ? { encounterId } : { origin: text }),
      ...(renalImpairment ? { renalImpairment } : {}),
      items: said.items,
    },
  };
}

/** What the registration starts with when it copies a prescription. */
export const paperFieldsFrom = (
  source: Pick<
    PrescriptionDetail,
    'diagnosis' | 'origin' | 'encounterId' | 'encounter' | 'renalImpairment'
  >,
  today: string,
): PaperFields => ({
  date: today,
  diagnosis: source.diagnosis ?? source.encounter?.diagnosis ?? null,
  hasEncounter: source.origin === null,
  encounterId: source.encounterId ?? '',
  origin: source.origin ?? '',
  renalImpairment: source.renalImpairment,
});

/** The line of an item as the form would have it written. */
function copiedLine({
  medicationId,
  quantity,
  posology,
  instructions,
}: Prescription['items'][number]): PrescriptionLine {
  const line = {
    ...emptyPrescriptionLine(),
    medicationId,
    instructions: instructions ?? '',
  };
  if (!posology) return line;
  const { dose, every, everyUnit, duration, durationUnit } = posology;
  const times = durationUnit === 'TIMES';
  return {
    ...line,
    dose: String(dose).replace('.', ','),
    every: every === null ? '' : String(every),
    everyUnit: everyUnit ?? line.everyUnit,
    duration: String(duration),
    durationUnit,
    // Units corrected by hand stay; the others follow the total.
    units:
      times && quantity !== posologyTotal({ dose, duration, durationUnit })
        ? String(quantity)
        : null,
  };
}

/** A line per item of a prescription, and what has to be filled by hand. */
export function copiedLines(
  items: Prescription['items'],
  /** What can be prescribed today. */
  catalog: readonly Pick<Medication, 'id'>[],
): { lines: PrescriptionLine[]; notes: string[] } {
  const notes: string[] = [];
  const lines = items.map((item) => {
    const line = copiedLine(item);
    const name = articleLabel(item.medication);
    if (!catalog.some(({ id }) => id === item.medicationId)) {
      notes.push(
        `«${name}» ya no se puede recetar: elige otro medicamento o quita la línea.`,
      );
      return { ...line, medicationId: '' };
    }
    if (!item.posology)
      notes.push(
        `«${name}» se recetó sin posología (${item.quantity} ${item.quantity === 1 ? 'unidad' : 'unidades'}): complétala.`,
      );
    return line;
  });
  return { lines, notes };
}

/** When it was written: the day on the paper, or the instant of one made here. */
export const prescriptionDate = ({
  date,
  paperRegisteredAt,
}: Pick<Prescription, 'date' | 'paperRegisteredAt'>) =>
  paperRegisteredAt
    ? formatDay(chileDay(new Date(date)))
    : formatDateTime(date);

/** What only one typed from paper says; nothing for the others. */
export function paperLines({
  paperRegisteredAt,
  diagnosis,
  origin,
}: Pick<Prescription, 'paperRegisteredAt' | 'diagnosis' | 'origin'>): string[] {
  if (!paperRegisteredAt) return [];
  return [
    `Receta en papel, registrada el ${formatDay(chileDay(new Date(paperRegisteredAt)))}`,
    ...(diagnosis ? [`Diagnóstico: ${diagnosisLabel(diagnosis)}`] : []),
    ...(origin ? [`Origen: ${origin}`] : []),
  ];
}
