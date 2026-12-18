import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';

/**
 * Whether a patient takes new records. A passive patient is read-only until it
 * is reactivated (docs/patient-status.md): RAYEN does not delete patients.
 */
export type PatientStatus = 'ACTIVE' | 'PASSIVE';

/** Which patients a list shows: `status` of GET /patients. */
export type PatientListStatus = PatientStatus | 'ALL';

/** What a list shows when nothing else is asked, and what the API answers then. */
export const DEFAULT_PATIENT_LIST_STATUS: PatientListStatus = 'ACTIVE';

export const PATIENT_STATUS_FILTERS: ReadonlyArray<{
  value: PatientListStatus;
  label: string;
}> = [
  { value: 'ACTIVE', label: 'Activos' },
  { value: 'PASSIVE', label: 'Pasivos' },
  { value: 'ALL', label: 'Todos' },
];

const STATUS_LABELS: Record<PatientStatus, string> = {
  ACTIVE: 'Activo',
  PASSIVE: 'Pasivo',
};

/** The Spanish name of a status. */
export function patientStatusLabel(status: PatientStatus): string {
  return STATUS_LABELS[status];
}

/** Whether new records may be written for this patient. */
export const canRecordFor = (patient: { status: PatientStatus }): boolean =>
  patient.status === 'ACTIVE';

/** Shown where a form would be, for a passive patient. */
export const PASSIVE_PATIENT_NOTICE =
  'Paciente pasivo: su ficha es de solo lectura. Reactívalo para registrar datos nuevos.';

/** What to tell the user when a write was refused because the patient is passive. */
export const PASSIVE_REFUSAL_MESSAGE =
  'El paciente está pasivo. Reactívalo para registrar datos nuevos.';

/** The refusal of a write to a passive patient: 409 PATIENT_PASSIVE. */
export const isPassiveRefusal = (error: unknown): boolean =>
  error instanceof ApiError && error.code === 'PATIENT_PASSIVE';

/** The route that moves a patient to `target`. */
export const patientStatusPath = (id: string, target: PatientStatus): string =>
  `/patients/${encodeURIComponent(id)}/${
    target === 'PASSIVE' ? 'passivate' : 'reactivate'
  }`;

/** What to tell the user when passivating or reactivating a patient fails. */
export function changeStatusFailureMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'PATIENT_NOT_FOUND')
    return 'No se encontró el paciente.';
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el estado del paciente cambió. Revisa la ficha antes de intentarlo de nuevo.';
  return 'No se pudo cambiar el estado del paciente. Inténtalo de nuevo.';
}
