import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import {
  diagnosesProblem,
  diagnosisInputs,
  sameDiagnoses,
  type EncounterDiagnosis,
} from './diagnoses.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';
import {
  isUuid,
  type Appointment,
  type Encounter,
  type EncounterStatus,
} from './patient-record.ts';

/** The statuses an encounter can have, in the order of its life. */
export const ENCOUNTER_STATUSES: readonly EncounterStatus[] = [
  'SCHEDULED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
];

const TEXT_FIELDS = [
  'symptoms',
  'soapSubjective',
  'soapObjective',
  'soapAssessment',
  'soapPlan',
] as const;
type TextField = (typeof TEXT_FIELDS)[number];

/** What the encounter form collects: the status, the symptoms and the four SOAP sections as text and the diagnoses. */
export interface EncounterFormValues {
  status: EncounterStatus;
  symptoms: string;
  soapSubjective: string;
  soapObjective: string;
  soapAssessment: string;
  soapPlan: string;
  diagnoses: EncounterDiagnosis[];
}

/** An encounter that is being registered: in progress, with nothing written yet (an assumption of the UI). */
export function newEncounterForm(): EncounterFormValues {
  return {
    status: 'IN_PROGRESS',
    symptoms: '',
    soapSubjective: '',
    soapObjective: '',
    soapAssessment: '',
    soapPlan: '',
    diagnoses: [],
  };
}

/** The form of an encounter that exists: its status, its text (empty where it has none) and its diagnoses. */
export function encounterFormOf(
  encounter: Pick<
    Encounter,
    'status' | 'diagnoses' | (typeof TEXT_FIELDS)[number]
  >,
): EncounterFormValues {
  return {
    status: encounter.status,
    symptoms: encounter.symptoms ?? '',
    soapSubjective: encounter.soapSubjective ?? '',
    soapObjective: encounter.soapObjective ?? '',
    soapAssessment: encounter.soapAssessment ?? '',
    soapPlan: encounter.soapPlan ?? '',
    diagnoses: encounter.diagnoses.map((diagnosis) => ({ ...diagnosis })),
  };
}

export interface EncounterFormErrors {
  appointmentId?: string;
  status?: string;
  diagnoses?: string;
}

/** The diagnoses of a write: the code and whether it is the principal, without the name. */
type DiagnosisBody = ReturnType<typeof diagnosisInputs>;

/** The body of POST /encounters. A section without text, and an empty list of diagnoses, are left out. */
export type CreateEncounterInput = {
  appointmentId: string;
  status: EncounterStatus;
  diagnoses?: DiagnosisBody;
} & Partial<Record<(typeof TEXT_FIELDS)[number], string>>;

/**
 * The body of PATCH /encounters/:id: only what the user changed. An emptied
 * section is sent as empty text, so it can still be emptied, and the diagnoses
 * are sent as an empty list to clear them.
 */
export type UpdateEncounterInput = Partial<
  Omit<EncounterFormValues, 'diagnoses'>
> & { diagnoses?: DiagnosisBody };

export type EncounterResult<Input> =
  { ok: true; input: Input } | { ok: false; errors: EncounterFormErrors };

const hasText = (text: string) => text.trim() !== '';

const knownStatus = (status: string): status is EncounterStatus =>
  (ENCOUNTER_STATUSES as readonly string[]).includes(status);

const COMPLETION_NEEDS_DIAGNOSIS =
  'Para completar el encuentro, agrega al menos un diagnóstico.';

/**
 * Why a status cannot be saved with this list, or null when it can: the API
 * completes an encounter only when it has a diagnosis, and a completed one is
 * then frozen (docs/encounter-diagnosis.md). The other statuses need none.
 */
function completionProblem(
  status: EncounterStatus,
  diagnoses: readonly EncounterDiagnosis[],
): string | null {
  return status === 'COMPLETED' && diagnoses.length === 0
    ? COMPLETION_NEEDS_DIAGNOSIS
    : null;
}

/**
 * The body that creates an encounter from an appointment, checked the way
 * CreateEncounterDto does: a UUID for the appointment, one of the statuses and
 * a list of diagnoses the API would accept. The SOAP text is sent as written,
 * never trimmed: it is clinical.
 */
export function createEncounterInput(
  appointmentId: string,
  values: EncounterFormValues,
): EncounterResult<CreateEncounterInput> {
  const errors: EncounterFormErrors = {};
  if (!isUuid(appointmentId)) errors.appointmentId = 'La cita no es válida.';
  if (!knownStatus(values.status)) errors.status = 'Elige un estado válido.';
  const problem =
    diagnosesProblem(values.diagnoses) ??
    (knownStatus(values.status)
      ? completionProblem(values.status, values.diagnoses)
      : null);
  if (problem) errors.diagnoses = problem;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const input: CreateEncounterInput = { appointmentId, status: values.status };
  for (const field of TEXT_FIELDS)
    if (hasText(values[field])) input[field] = values[field];
  if (values.diagnoses.length > 0)
    input.diagnoses = diagnosisInputs(values.diagnoses);
  return { ok: true, input };
}

/**
 * The body that edits an encounter, checked the way UpdateEncounterDto does:
 * only the status and the sections that differ from `initial`, the values the
 * form was opened with. A section saved from another tab since then is not
 * written back with the text this form saw, as sending all of them would; the
 * API leaves out of the write whatever the body leaves out. When both tabs
 * change the same section the last save wins: the API has no version to check.
 * The text is sent as written, never trimmed (it is clinical), and a section
 * with no text counts as empty whichever way it was left. The diagnoses are
 * sent, whole, only when the list changed (in any order), and an unchanged list
 * is not checked: it is not this form's to refuse. The body is empty when
 * nothing changed.
 */
export function updateEncounterInput(
  values: EncounterFormValues,
  initial: EncounterFormValues,
): EncounterResult<UpdateEncounterInput> {
  if (!knownStatus(values.status))
    return { ok: false, errors: { status: 'Elige un estado válido.' } };
  const text = (form: EncounterFormValues, field: TextField) =>
    hasText(form[field]) ? form[field] : '';
  const input: UpdateEncounterInput = {};
  if (values.status !== initial.status) input.status = values.status;
  for (const field of TEXT_FIELDS)
    if (text(values, field) !== text(initial, field))
      input[field] = text(values, field);
  if (!sameDiagnoses(values.diagnoses, initial.diagnoses)) {
    const problem = diagnosesProblem(values.diagnoses);
    if (problem) return { ok: false, errors: { diagnoses: problem } };
    input.diagnoses = diagnosisInputs(values.diagnoses);
  }
  // Only an edit that completes is asked for a diagnosis, whether or not the
  // list changed: the list sent, or the one saved, is what the API counts.
  const completing =
    input.status === undefined
      ? null
      : completionProblem(input.status, values.diagnoses);
  if (completing) return { ok: false, errors: { diagnoses: completing } };
  return { ok: true, input };
}

/** Whether the API still lets the encounter be edited: only a completed one is locked. */
export function canEditEncounter(
  encounter: Pick<Encounter, 'status'>,
): boolean {
  return encounter.status !== 'COMPLETED';
}

const COMPLETED_ENCOUNTER =
  'El encuentro está completado y ya no se puede editar.';
const CANCELLED_APPOINTMENT = 'La cita está cancelada: no admite encuentros.';
const RECORDED_APPOINTMENT = 'Esta cita ya tiene un encuentro registrado.';

/**
 * Why an appointment cannot take a new encounter, or null when it can: one
 * appointment, one encounter, and none on a cancelled one. A cancelled one is
 * told as cancelled first, like the API.
 */
export function encounterBlockReason(
  appointment: Pick<Appointment, 'status' | 'hasEncounter'>,
): string | null {
  if (appointment.status === 'CANCELLED') return CANCELLED_APPOINTMENT;
  return appointment.hasEncounter ? RECORDED_APPOINTMENT : null;
}

/**
 * Why an open edit form can no longer save, or null when it can: the encounter
 * was completed meanwhile, in another tab, and the API refuses to edit it.
 */
export function encounterLockReason(
  encounter: Pick<Encounter, 'status'>,
): string | null {
  return canEditEncounter(encounter) ? null : COMPLETED_ENCOUNTER;
}

/** Whether the 400 details say the encounter was completed with no diagnosis (the API's own message). */
function refusesCompletion(details: unknown): boolean {
  return (
    Array.isArray(details) &&
    details.some(
      (detail: { field?: unknown; message?: unknown } | null) =>
        detail?.field === 'diagnoses' &&
        detail.message ===
          'diagnoses must have at least one entry to complete the encounter',
    )
  );
}

/** What to tell the user when creating or editing an encounter fails. */
export function saveEncounterFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError) {
    if (error.code === 'ENCOUNTER_COMPLETED') return COMPLETED_ENCOUNTER;
    if (error.code === 'ENCOUNTER_NOT_FOUND')
      return 'No se encontró el encuentro.';
    if (error.code === 'APPOINTMENT_NOT_FOUND')
      return 'No se encontró la cita.';
    if (error.code === 'APPOINTMENT_CANCELLED') return CANCELLED_APPOINTMENT;
    if (error.code === 'PROFESSIONAL_NOT_FOUND')
      return 'La cuenta del profesional de la cita no está activa: no admite un encuentro.';
    if (error.code === 'ENCOUNTER_ALREADY_RECORDED')
      return RECORDED_APPOINTMENT;
    if (error.status === 400)
      return refusesCompletion(error.details)
        ? COMPLETION_NEEDS_DIAGNOSIS
        : 'Revisa los datos del formulario e inténtalo de nuevo.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el encuentro quedó guardado. Revisa el historial antes de intentarlo de nuevo.';
  return 'No se pudo guardar el encuentro. Inténtalo de nuevo.';
}
