import {
  ApiError,
  SubmissionUnconfirmedError,
  type Page,
  type PageMeta,
} from './api-client.ts';
import type { PatientListParams } from './query-keys.ts';

/** A patient as GET /patients answers it. */
export interface Patient {
  id: string;
  rut: string;
  firstName: string;
  lastName: string;
  /** An ISO 8601 timestamp: the day of birth at midnight UTC. */
  dateOfBirth: string;
  familyId: string | null;
}

/** The longest search GET /patients accepts. */
export const PATIENT_SEARCH_MAX_LENGTH = 100;

/**
 * The parameters of a list request: the trimmed search, cut to the length the
 * API accepts, and a page only after the first. A blank search and the first
 * page are the plain list, so they are left out and share one cache entry.
 */
export function patientListParams(
  search: string,
  page: number,
): PatientListParams {
  const text = search.trim().slice(0, PATIENT_SEARCH_MAX_LENGTH).trim();
  return {
    ...(text ? { search: text } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
  };
}

/** The path of GET /patients for these parameters. */
export function patientsPath({ search, page }: PatientListParams): string {
  const query = new globalThis.URLSearchParams();
  if (search !== undefined) query.set('search', search);
  if (page !== undefined) query.set('page', String(page));
  const text = query.toString();
  return text ? `/patients?${text}` : '/patients';
}

export interface PageSummary {
  /** The first and last row number shown; both 0 when there are no rows. */
  from: number;
  to: number;
  total: number;
  page: number;
  /** At least 1, so an empty result still reads "page 1 of 1". */
  pageCount: number;
  hasPrevious: boolean;
  hasNext: boolean;
}

/** What a page of `itemCount` rows shows about its place in the whole list. */
export function pageSummary(meta: PageMeta, itemCount: number): PageSummary {
  const { total, page, pageSize } = meta;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const from = itemCount === 0 ? 0 : (page - 1) * pageSize + 1;
  return {
    from,
    to: itemCount === 0 ? 0 : from + itemCount - 1,
    total,
    page,
    pageCount,
    hasPrevious: page > 1,
    hasNext: page < pageCount,
  };
}

/**
 * The page a list shows: the one just read, or, while the page asked for has
 * none (it is loading, or it failed), the last page read of the same list. The
 * `scope` names the list (resource and patient), so rows read for one never show
 * under another.
 */
export function pageShown<T>(
  current: Page<T> | undefined,
  lastRead: Readonly<{ scope: string; page: Page<T> }> | null,
  scope: string,
): Page<T> | null {
  return current ?? (lastRead?.scope === scope ? lastRead.page : null);
}

/** ASSUMPTION, as in the API: the values to confirm against the registry NINA imitates. */
export type Sex = 'FEMALE' | 'MALE' | 'INDETERMINATE';

export const SEX_OPTIONS: ReadonlyArray<{ value: Sex; label: string }> = [
  { value: 'FEMALE', label: 'Femenino' },
  { value: 'MALE', label: 'Masculino' },
  { value: 'INDETERMINATE', label: 'Indeterminado' },
];

/** What the create form collects. The API derives everything else. */
export interface PatientFormValues {
  rut: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  /** Empty until one is chosen. */
  sex: Sex | '';
}

/** The body of POST /patients: no simulated flag and no family. */
export type CreatePatientInput = Omit<PatientFormValues, 'sex'> & { sex: Sex };

export type PatientFormErrors = Partial<
  Record<keyof PatientFormValues, string>
>;

export type PatientFormResult =
  | { ok: true; input: CreatePatientInput }
  | { ok: false; errors: PatientFormErrors };

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Whether the text is a real calendar day written year-month-day. `Date`
 * cannot say: it turns 2024-02-31 into the 1st of March.
 */
function isCalendarDate(text: string): boolean {
  const match = DATE.exec(text);
  if (!match) return false;
  const [year, month, day] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ];
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= DAYS_IN_MONTH[month - 1] + (leap && month === 2 ? 1 : 0);
}

/**
 * Checks the create form the way CreatePatientDto does (a RUT, names and an
 * ISO date) and a little more: a text of spaces counts as blank, and the date
 * must be a day that exists. Every failing field is reported at once.
 */
export function validatePatientForm(
  values: PatientFormValues,
): PatientFormResult {
  const sex = SEX_OPTIONS.find((option) => option.value === values.sex)?.value;
  const input = {
    rut: values.rut.trim(),
    firstName: values.firstName.trim(),
    lastName: values.lastName.trim(),
    dateOfBirth: values.dateOfBirth.trim(),
    sex,
  };
  const errors: PatientFormErrors = {};
  if (!input.rut) errors.rut = 'Ingresa el RUT.';
  if (!input.firstName) errors.firstName = 'Ingresa los nombres.';
  if (!input.lastName) errors.lastName = 'Ingresa los apellidos.';
  if (!isCalendarDate(input.dateOfBirth))
    errors.dateOfBirth = 'Ingresa una fecha de nacimiento válida.';
  if (!sex) errors.sex = 'Elige el sexo.';
  return Object.keys(errors).length === 0 && sex
    ? { ok: true, input: { ...input, sex } }
    : { ok: false, errors };
}

/** What to tell the user when POST /patients fails. */
export function createPatientFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'PATIENT_RUT_TAKEN')
      return 'Ya existe un paciente con ese RUT.';
    if (error.status === 400)
      return 'Revisa los datos del formulario e inténtalo de nuevo.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el paciente quedó registrado. Busca su RUT antes de intentarlo de nuevo.';
  return 'No se pudo crear el paciente. Inténtalo de nuevo.';
}
