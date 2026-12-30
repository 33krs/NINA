import { isCalendarDate } from './date-input.ts';
import { liveQuery } from './live-search.ts';
import {
  ApiError,
  SubmissionUnconfirmedError,
  type Page,
  type PageMeta,
} from './api-client.ts';
import {
  DEFAULT_PATIENT_LIST_STATUS,
  patientStatusLabel,
  type PatientListStatus,
  type PatientStatus,
} from './patient-status.ts';
import {
  validateInsurance,
  type FonasaTier,
  type HealthInsurance,
  type InsuranceInput,
} from './patient-insurance.ts';
import {
  validateGestation,
  type GestationInput,
  type PatientGestation,
} from './patient-gestation.ts';
import {
  validateBirthWeight,
  type BirthWeightInput,
  type PatientBirthWeight,
} from './patient-birth-weight.ts';
import type { PatientListParams } from './query-keys.ts';

/** A patient as GET /patients answers it. */
export interface Patient {
  id: string;
  identificationType: IdentificationType;
  /** Only a RUN patient has one. */
  rut: string | null;
  /** The mother of a newborn without RUN, linked or written by hand. */
  motherId: string | null;
  motherName: string | null;
  motherRut: string | null;
  foreignDocumentNumber: string | null;
  foreignDocumentCountry: string | null;
  /** Null for patients created before the sex was recorded. */
  sex: Sex | null;
  /** Both null for patients created before the previsión was recorded. */
  healthInsurance: HealthInsurance | null;
  fonasaTier: FonasaTier | null;
  /** Both null for patients created before the gestational age was recorded. */
  gestationalWeeksAtBirth: PatientGestation['gestationalWeeksAtBirth'];
  gestationalDaysAtBirth: PatientGestation['gestationalDaysAtBirth'];
  /** Null for patients created before the birth weight was recorded. */
  birthWeightGrams: PatientBirthWeight['birthWeightGrams'];
  firstName: string;
  lastName: string;
  /** An ISO 8601 timestamp: the day of birth at midnight UTC. */
  dateOfBirth: string;
  familyId: string | null;
  /** A passive patient is read-only until it is reactivated. */
  status: PatientStatus;
  /** When the status last changed; null for a patient that never changed it. */
  statusChangedAt: string | null;
}

/** The longest search GET /patients accepts. */
export const PATIENT_SEARCH_MAX_LENGTH = 100;

/**
 * The parameters of a list request: the trimmed search, cut to the length the
 * API accepts, and a page only after the first. A blank search and the first
 * page are the plain list, so they are left out and share one cache entry; so
 * is the active status, which is what the API lists by default.
 */
export function patientListParams(
  search: string,
  page: number,
  status: PatientListStatus = DEFAULT_PATIENT_LIST_STATUS,
): PatientListParams {
  const text = search.trim().slice(0, PATIENT_SEARCH_MAX_LENGTH).trim();
  return {
    ...(text ? { search: text } : {}),
    ...(Number.isInteger(page) && page > 1 ? { page } : {}),
    ...(status === DEFAULT_PATIENT_LIST_STATUS ? {} : { status }),
  };
}

/**
 * What the patient list asks the API for: every patient while the text is too
 * short to search, then the search once the typing rests. Null meanwhile, so the
 * matches of another text are never shown under this one.
 */
export function listSearch(text: string, rested: string | null): string | null {
  return liveQuery(text) === null ? '' : rested;
}

/** The path of GET /patients for these parameters. */
export function patientsPath({
  search,
  page,
  status,
}: PatientListParams): string {
  const query = new globalThis.URLSearchParams();
  if (search !== undefined) query.set('search', search);
  if (page !== undefined) query.set('page', String(page));
  if (status !== undefined) query.set('status', status);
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

/** Shown for a patient whose sex was never recorded. */
export function sexLabel(sex: Sex | null): string {
  return (
    SEX_OPTIONS.find((option) => option.value === sex)?.label ?? 'Sin registrar'
  );
}

/** How a patient is identified, as in RAYEN's admission (docs/patient-identification.md). */
export type IdentificationType = 'RUN' | 'NEWBORN_NO_RUN' | 'FOREIGN_NO_RUN';

export const IDENTIFICATION_OPTIONS: ReadonlyArray<{
  value: IdentificationType;
  label: string;
}> = [
  { value: 'RUN', label: 'Con RUN' },
  { value: 'NEWBORN_NO_RUN', label: 'Recién nacido sin RUN' },
  { value: 'FOREIGN_NO_RUN', label: 'Extranjero sin RUN' },
];

/** The longest foreign document number the API accepts. */
export const FOREIGN_DOCUMENT_MAX_LENGTH = 30;

/** The identification shown next to a patient's name. */
export function patientIdentification(
  patient: Pick<
    Patient,
    | 'identificationType'
    | 'rut'
    | 'foreignDocumentNumber'
    | 'foreignDocumentCountry'
  >,
): string {
  if (patient.identificationType === 'NEWBORN_NO_RUN')
    return 'Recién nacido sin RUN';
  if (patient.identificationType === 'FOREIGN_NO_RUN')
    return `Extranjero sin RUN · documento ${patient.foreignDocumentNumber} (${patient.foreignDocumentCountry})`;
  return `RUT ${patient.rut}`;
}

/** How a patient is offered in a search; a passive one says so. */
export function patientLabel(
  patient: Pick<
    Patient,
    | 'firstName'
    | 'lastName'
    | 'status'
    | 'identificationType'
    | 'rut'
    | 'foreignDocumentNumber'
    | 'foreignDocumentCountry'
  >,
): string {
  const label = `${patient.lastName}, ${patient.firstName} · ${patientIdentification(patient)}`;
  return patient.status === 'PASSIVE'
    ? `${label} · ${patientStatusLabel(patient.status)}`
    : label;
}

/** What the create form collects. The API derives everything else. */
export interface PatientFormValues {
  identificationType: IdentificationType;
  rut: string;
  motherId: string;
  /** The mother is not a patient: her name and RUT are sent instead. */
  motherByHand: boolean;
  motherName: string;
  motherRut: string;
  foreignDocumentNumber: string;
  foreignDocumentCountry: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  /** Empty until one is chosen. */
  sex: Sex | '';
  healthInsurance: HealthInsurance | '';
  /** Sent only with FONASA. */
  fonasaTier: FonasaTier | '';
  /** Blank when not recorded; both or neither are sent. */
  gestationalWeeksAtBirth: string;
  gestationalDaysAtBirth: string;
  /** Blank when not recorded. */
  birthWeightGrams: string;
}

export const EMPTY_PATIENT_FORM: PatientFormValues = {
  identificationType: 'RUN',
  rut: '',
  motherId: '',
  motherByHand: false,
  motherName: '',
  motherRut: '',
  foreignDocumentNumber: '',
  foreignDocumentCountry: '',
  firstName: '',
  lastName: '',
  dateOfBirth: '',
  sex: '',
  healthInsurance: '',
  fonasaTier: '',
  gestationalWeeksAtBirth: '',
  gestationalDaysAtBirth: '',
  birthWeightGrams: '',
};

interface PersonInput {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  sex: Sex;
}

/**
 * The body of POST /patients: no simulated flag and no family, and only the
 * identifier of the chosen type. A RUN patient sends no type, as before.
 */
export type CreatePatientInput = PersonInput &
  InsuranceInput &
  GestationInput &
  BirthWeightInput &
  (
    | { rut: string }
    | { identificationType: 'NEWBORN_NO_RUN'; motherId: string }
    | {
        identificationType: 'NEWBORN_NO_RUN';
        motherName: string;
        motherRut: string;
      }
    | {
        identificationType: 'FOREIGN_NO_RUN';
        foreignDocumentNumber: string;
        foreignDocumentCountry: string;
      }
  );

export type PatientFormErrors = Partial<
  Record<keyof PatientFormValues, string>
>;

export type PatientFormResult =
  | { ok: true; input: CreatePatientInput }
  | { ok: false; errors: PatientFormErrors };

/** Birth data is asked for until this age, in whole years. */
export const BIRTH_DATA_UNTIL_YEARS = 2;

/** Whether someone born that day, a real one, has not turned that age yet. */
export function isYoungerThan(
  dateOfBirth: string,
  years: number,
  today: string,
): boolean {
  if (!isCalendarDate(dateOfBirth) || dateOfBirth > today) return false;
  // The days are compared as texts, so the year keeps its four digits.
  const year = String(Number(dateOfBirth.slice(0, 4)) + years).padStart(4, '0');
  return today < `${year}${dateOfBirth.slice(4)}`;
}

/**
 * Whether the day of birth is that of a small child: a real day, not after
 * today, and less than two years ago. Both are YYYY-MM-DD.
 */
export function asksBirthData(dateOfBirth: string, today: string): boolean {
  return isYoungerThan(dateOfBirth, BIRTH_DATA_UNTIL_YEARS, today);
}

/**
 * The form with another day of birth. One that is not a small child's drops
 * what only a baby has, so nothing hidden is ever sent.
 */
export function withDateOfBirth(
  values: PatientFormValues,
  dateOfBirth: string,
  today: string,
): PatientFormValues {
  if (asksBirthData(dateOfBirth, today)) return { ...values, dateOfBirth };
  const {
    motherId,
    motherByHand,
    motherName,
    motherRut,
    gestationalWeeksAtBirth,
    gestationalDaysAtBirth,
    birthWeightGrams,
  } = EMPTY_PATIENT_FORM;
  return {
    ...values,
    dateOfBirth,
    identificationType:
      values.identificationType === 'NEWBORN_NO_RUN'
        ? 'RUN'
        : values.identificationType,
    motherId,
    motherByHand,
    motherName,
    motherRut,
    gestationalWeeksAtBirth,
    gestationalDaysAtBirth,
    birthWeightGrams,
  };
}

/**
 * Checks the create form the way CreatePatientDto does (a RUT, names and an
 * ISO date) and a little more: a text of spaces counts as blank, and the date
 * must be a day that exists. Every failing field is reported at once.
 */
export function validatePatientForm(
  values: PatientFormValues,
): PatientFormResult {
  const type = values.identificationType ?? 'RUN';
  const sex = SEX_OPTIONS.find((option) => option.value === values.sex)?.value;
  const errors: PatientFormErrors = {};
  let identification: Record<string, string> = {};
  if (type === 'RUN') {
    identification = { rut: values.rut.trim() };
    if (!identification.rut) errors.rut = 'Ingresa el RUT.';
  } else if (type === 'NEWBORN_NO_RUN' && values.motherByHand) {
    identification = {
      identificationType: type,
      motherName: values.motherName.trim(),
      motherRut: values.motherRut.trim(),
    };
    if (!identification.motherName)
      errors.motherName = 'Ingresa el nombre de la madre.';
    if (!identification.motherRut)
      errors.motherRut = 'Ingresa el RUT de la madre.';
  } else if (type === 'NEWBORN_NO_RUN') {
    identification = { identificationType: type, motherId: values.motherId };
    if (!values.motherId) errors.motherId = 'Elige a la madre.';
  } else {
    const number = values.foreignDocumentNumber.trim();
    const country = values.foreignDocumentCountry.trim().toUpperCase();
    identification = {
      identificationType: type,
      foreignDocumentNumber: number,
      foreignDocumentCountry: country,
    };
    if (!number)
      errors.foreignDocumentNumber = 'Ingresa el número de documento.';
    else if (number.length > FOREIGN_DOCUMENT_MAX_LENGTH)
      errors.foreignDocumentNumber = `El documento tiene como máximo ${FOREIGN_DOCUMENT_MAX_LENGTH} caracteres.`;
    if (!/^[A-Z]{2}$/.test(country))
      errors.foreignDocumentCountry =
        'Ingresa el país del documento con dos letras, por ejemplo PE.';
  }
  const person = {
    firstName: values.firstName.trim(),
    lastName: values.lastName.trim(),
    dateOfBirth: values.dateOfBirth.trim(),
  };
  if (!person.firstName) errors.firstName = 'Ingresa los nombres.';
  if (!person.lastName) errors.lastName = 'Ingresa los apellidos.';
  if (!isCalendarDate(person.dateOfBirth))
    errors.dateOfBirth = 'Ingresa una fecha de nacimiento válida.';
  if (!sex) errors.sex = 'Elige el sexo.';
  const insurance = validateInsurance(values);
  Object.assign(errors, insurance.errors);
  const gestation = validateGestation(values);
  Object.assign(errors, gestation.errors);
  const birthWeight = validateBirthWeight(values);
  Object.assign(errors, birthWeight.errors);
  return Object.keys(errors).length === 0 &&
    sex &&
    'input' in insurance &&
    'input' in gestation &&
    'input' in birthWeight
    ? {
        ok: true,
        input: {
          ...identification,
          ...person,
          sex,
          ...insurance.input,
          ...gestation.input,
          ...birthWeight.input,
        } as CreatePatientInput,
      }
    : { ok: false, errors };
}

/** What to tell the user when POST /patients fails. */
export function createPatientFailureMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'PATIENT_RUT_TAKEN')
      return 'Ya existe un paciente con ese RUT.';
    if (error.code === 'PATIENT_DOCUMENT_TAKEN')
      return 'Ya existe un paciente con ese documento extranjero.';
    if (error.code === 'INVALID_MOTHER_REFERENCE')
      return 'La madre elegida no es un paciente simulado registrado.';
    if (error.status === 400)
      return 'Revisa los datos del formulario e inténtalo de nuevo.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si el paciente quedó registrado. Búscalo antes de intentarlo de nuevo.';
  return 'No se pudo crear el paciente. Inténtalo de nuevo.';
}

/** The age on a day, both year-month-day: in months under two years. */
export function ageText(dateOfBirth: string, today: string): string {
  const [year, month, day] = dateOfBirth.slice(0, 10).split('-').map(Number);
  const [thisYear, thisMonth, thisDay] = today.split('-').map(Number);
  const months =
    (thisYear - year) * 12 + thisMonth - month - (thisDay < day ? 1 : 0);
  if (months < 1) return 'Menos de 1 mes';
  if (months < 24) return months === 1 ? '1 mes' : `${months} meses`;
  return `${Math.floor(months / 12)} años`;
}
