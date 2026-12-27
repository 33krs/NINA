import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { diagnosisLabel, type Diagnosis } from './diagnoses.ts';
import { formatDay, patientDetailPath } from './patient-record.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';
import type { PageParams } from './query-keys.ts';

/**
 * A health problem of a patient, as GET /patients/:id/problems answers it
 * (docs/health-problems.md): days are YYYY-MM-DD and the name is the catalog's.
 */
export interface HealthProblem extends Diagnosis {
  id: string;
  status: 'ACTIVE' | 'RESOLVED';
  startedOn: string;
  resolvedOn: string | null;
}

export const patientHealthProblemsPath = (id: string, { page }: PageParams) => {
  const path = `${patientDetailPath(id)}/problems`;
  return page === undefined ? path : `${path}?page=${page}`;
};

export const resolveHealthProblemPath = (
  patientId: string,
  problemId: string,
) =>
  `${patientDetailPath(patientId)}/problems/${encodeURIComponent(problemId)}/resolve`;

/** What the add form holds: the diagnosis chosen from the catalog and an optional start day. */
export interface HealthProblemFormValues {
  diagnosis: Diagnosis | null;
  startedOn: string;
}

export interface HealthProblemFormErrors {
  diagnosis?: string;
  startedOn?: string;
}

export const newHealthProblemForm = (): HealthProblemFormValues => ({
  diagnosis: null,
  startedOn: '',
});

/** Whether a value is a real YYYY-MM-DD day (not 2026-02-30). */
function isRealDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

const INVALID_DAY = 'Ingresa una fecha válida.';

/**
 * What is wrong with the add form, in Spanish, before anything is sent. `today`
 * is the Chile day and `born` the day of birth, both YYYY-MM-DD; the API checks
 * the same rules (the start is not future and not before the birth).
 */
export function healthProblemFormErrors(
  values: HealthProblemFormValues,
  { today, born }: Readonly<{ today: string; born?: string }>,
): HealthProblemFormErrors {
  const errors: HealthProblemFormErrors = {};
  if (!values.diagnosis)
    errors.diagnosis = 'Elige un diagnóstico del catálogo.';
  const day = values.startedOn.trim();
  if (day !== '') {
    if (!isRealDay(day)) errors.startedOn = INVALID_DAY;
    else if (day > today)
      errors.startedOn = 'La fecha de inicio no puede ser futura.';
    else if (born && day < born)
      errors.startedOn =
        'La fecha de inicio no puede ser anterior al nacimiento.';
  }
  return errors;
}

/** The body of POST /patients/:id/problems: the day only when the user gave one. */
export function createHealthProblemInput(values: HealthProblemFormValues): {
  code: string;
  startedOn?: string;
} {
  const day = values.startedOn.trim();
  return {
    code: values.diagnosis?.code ?? '',
    ...(day === '' ? {} : { startedOn: day }),
  };
}

/** The body of the resolution: the day only when the user gave one (the API uses today). */
export function resolveHealthProblemInput(resolvedOn: string): {
  resolvedOn?: string;
} {
  const day = resolvedOn.trim();
  return day === '' ? {} : { resolvedOn: day };
}

/** Why a resolution day cannot be sent, or null when it can (an empty day means today). */
export function resolutionError(
  resolvedOn: string,
  startedOn: string,
  today: string,
): string | null {
  const day = resolvedOn.trim();
  if (day === '') return null;
  if (!isRealDay(day)) return INVALID_DAY;
  if (day > today) return 'La fecha de resolución no puede ser futura.';
  if (day < startedOn)
    return 'La fecha de resolución no puede ser anterior al inicio.';
  return null;
}

/** A problem by its code and name; only the code when it has no name. */
export const problemLabel = (problem: Diagnosis): string =>
  diagnosisLabel(problem);

/** When a problem started and, if it is resolved, when it ended. */
export function problemDates(
  problem: Pick<HealthProblem, 'startedOn' | 'resolvedOn'>,
): string {
  const since = `Desde ${formatDay(problem.startedOn)}`;
  return problem.resolvedOn
    ? `${since} · resuelto el ${formatDay(problem.resolvedOn)}`
    : since;
}

/** The list of a page as the sheet shows it: active problems and resolved history, in order. */
export function splitProblems(items: readonly HealthProblem[]): {
  active: HealthProblem[];
  resolved: HealthProblem[];
} {
  return {
    active: items.filter(({ status }) => status === 'ACTIVE'),
    resolved: items.filter(({ status }) => status === 'RESOLVED'),
  };
}

/**
 * Whether to say there are no active problems. Every active problem is on the
 * first page, so a later page (resolved history only) must not say it.
 */
export function showsNoActiveNotice(
  page: number,
  activeCount: number,
): boolean {
  return page === 1 && activeCount === 0;
}

/** What to tell the user when adding a problem fails. */
export function saveHealthProblemFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError) {
    if (error.code === 'PROBLEM_ALREADY_ACTIVE')
      return 'Esta patología ya está activa en el paciente.';
    if (error.code === 'PATIENT_NOT_FOUND')
      return 'No se encontró el paciente.';
    if (error.status === 400)
      return 'Revisa el diagnóstico y la fecha e inténtalo de nuevo.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si la patología quedó guardada. Revisa la lista antes de intentarlo de nuevo.';
  return 'No se pudo guardar la patología. Inténtalo de nuevo.';
}

/** What to tell the user when resolving a problem fails. */
export function resolveHealthProblemFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError) {
    if (error.code === 'PROBLEM_ALREADY_RESOLVED')
      return 'Esta patología ya estaba resuelta. Actualiza la lista.';
    if (error.code === 'PROBLEM_NOT_FOUND')
      return 'No se encontró la patología.';
    if (error.code === 'PATIENT_NOT_FOUND')
      return 'No se encontró el paciente.';
    if (error.status === 400)
      return 'Revisa la fecha de resolución e inténtalo de nuevo.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si la patología quedó resuelta. Revisa la lista antes de intentarlo de nuevo.';
  return 'No se pudo resolver la patología. Inténtalo de nuevo.';
}
