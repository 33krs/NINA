import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';

/** One row of GET /waitlist. */
export interface WaitlistEntry {
  id: string;
  professionalId: string;
  /** ISO 8601 instant. */
  createdAt: string;
  patient: {
    id: string;
    firstName: string;
    lastName: string;
    status: 'ACTIVE' | 'PASSIVE';
  };
}

export const WAITLIST_PATH = '/waitlist';

export const waitlistPath = (professionalId: string) =>
  `${WAITLIST_PATH}?${new globalThis.URLSearchParams({ professionalId })}`;

const fullName = ({ patient }: WaitlistEntry) =>
  `${patient.lastName}, ${patient.firstName}`;

export const waitingName = (entry: WaitlistEntry) =>
  entry.patient.status === 'PASSIVE'
    ? `${fullName(entry)} (pasivo)`
    : fullName(entry);

/**
 * What to say when a slot becomes free: who can reserve it, longest waiting
 * first. Null when nobody can; a passive patient cannot.
 */
export function freedSlotNotice(
  when: string,
  entries: readonly WaitlistEntry[],
): string | null {
  const names = entries
    .filter(({ patient }) => patient.status === 'ACTIVE')
    .map(fullName);
  return names.length
    ? `Se liberó el horario del ${when}. En lista de espera: ${names.join('; ')}.`
    : null;
}

export function addWaitlistFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError) {
    if (error.code === 'WAITLIST_ENTRY_EXISTS')
      return 'El paciente ya está en la lista de espera.';
    if (error.code === 'PROFESSIONAL_NOT_FOUND')
      return 'Ese profesional ya no atiende.';
    if (error.code === 'PATIENT_NOT_FOUND')
      return 'No se encontró el paciente.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el paciente quedó en la lista. Revísala antes de intentarlo de nuevo.';
  return 'No se pudo agregar el paciente a la lista. Inténtalo de nuevo.';
}

export function removeWaitlistFailureMessage(error: unknown): string {
  if (error instanceof ApiError && error.code === 'WAITLIST_ENTRY_NOT_FOUND')
    return 'El paciente ya no estaba en la lista.';
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el paciente salió de la lista. Revísala antes de intentarlo de nuevo.';
  return 'No se pudo quitar el paciente de la lista. Inténtalo de nuevo.';
}
