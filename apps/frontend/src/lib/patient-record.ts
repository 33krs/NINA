import { ApiError } from './api-client.ts';
import type { EncounterDiagnosis } from './diagnoses.ts';
import type { Patient } from './patients.ts';
import type { PageParams } from './query-keys.ts';

/** The family a patient belongs to, as GET /patients/:id answers it. */
export interface Family {
  id: string;
  code: string;
  address: string;
  /** A whole number; the API defines no labels for it. */
  socialRiskLevel: number;
}

/** GET /patients/:id: the patient and its family, or null without one. */
export interface PatientDetail extends Patient {
  family: Family | null;
}

export type EncounterStatus =
  'SCHEDULED' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

/** One row of GET /patients/:id/encounters. */
export interface Encounter {
  id: string;
  patientId: string;
  appointmentId: string | null;
  professionalId: string;
  /** An ISO 8601 instant. */
  date: string;
  status: EncounterStatus;
  /** What the patient reports, before the SOAP note. */
  symptoms: string | null;
  soapSubjective: string | null;
  soapObjective: string | null;
  soapAssessment: string | null;
  soapPlan: string | null;
  /** The principal first, then by code; empty when the encounter has none. */
  diagnoses: EncounterDiagnosis[];
}

export type AppointmentStatus = 'PENDING' | 'CONFIRMED' | 'CANCELLED';

/** One row of GET /patients/:id/appointments. */
export interface Appointment {
  id: string;
  patientId: string;
  professionalId: string;
  /** ISO 8601 instants. */
  startTime: string;
  endTime: string;
  status: AppointmentStatus;
  /** Whether an encounter already points at it: an appointment takes only one. */
  hasEncounter: boolean;
}

/** One row of GET /patients/:id/immunizations. */
export interface Immunization {
  id: string;
  patientId: string;
  vaccineCode: string;
  /** Its name in the catalogue, or the code itself when it has none. */
  vaccineName: string;
  /** A day written YYYY-MM-DD. */
  dateAdministered: string;
  payloadRNI: unknown;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The page that shows the record of one patient. */
export function patientSheetHref(id: string): string {
  return `/app/patients?id=${encodeURIComponent(id)}`;
}

/** Whether the text is a UUID, the only form of id the API accepts. */
export const isUuid = (value: string): boolean => UUID.test(value);

/** The patient a URL asks for: only a UUID, so nothing else reaches the API. */
export function patientIdFromSearch(value: string | null): string | null {
  return value !== null && isUuid(value) ? value : null;
}

/** The parameters of a page of a patient's resource: a page only after the first. */
export function pageParams(page: number): PageParams {
  return Number.isInteger(page) && page > 1 ? { page } : {};
}

const withPage = (path: string, { page }: PageParams) =>
  page === undefined ? path : `${path}?page=${page}`;

export const patientDetailPath = (id: string) =>
  `/patients/${encodeURIComponent(id)}`;

export const patientEncountersPath = (id: string, params: PageParams) =>
  withPage(`${patientDetailPath(id)}/encounters`, params);

export const patientAppointmentsPath = (id: string, params: PageParams) =>
  withPage(`${patientDetailPath(id)}/appointments`, params);

export const patientImmunizationsPath = (id: string, params: PageParams) =>
  withPage(`${patientDetailPath(id)}/immunizations`, params);

/**
 * A day, day-month-year, from the first ten characters of a date or a
 * timestamp. It reads the text and never builds a Date, so no time zone can
 * move the day. Text that is not a date is returned as it came.
 */
export function formatDay(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value;
}

// Chile observes daylight saving time, and the encounters are clinical
// events of a Chilean practice, so they are written in its time.
const CHILE_TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Santiago',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  // h23, not hour12: false, which some engines write as 24:30 at midnight.
  hourCycle: 'h23',
});

/** An instant as day-month-year hour:minute in Chile; text that is not one is returned as it came. */
export function formatDateTime(value: string): string {
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return value;
  const parts = CHILE_TIME.formatToParts(instant);
  const part = (type: string) =>
    parts.find((candidate) => candidate.type === type)?.value ?? '';
  return `${part('day')}-${part('month')}-${part('year')} ${part('hour')}:${part('minute')}`;
}

const STATUS_LABELS: Record<EncounterStatus, string> = {
  SCHEDULED: 'Programado',
  IN_PROGRESS: 'En curso',
  COMPLETED: 'Completado',
  CANCELLED: 'Cancelado',
};

/** The label of a known key; a key the app does not know, or one every object inherits, is kept. */
function labelOf(
  labels: Readonly<Record<string, string>>,
  key: string,
): string {
  return Object.hasOwn(labels, key) ? labels[key] : key;
}

/** The Spanish name of an encounter status; a status the app does not know is kept. */
export function encounterStatusLabel(status: string): string {
  return labelOf(STATUS_LABELS, status);
}

const APPOINTMENT_LABELS: Record<AppointmentStatus, string> = {
  PENDING: 'Pendiente',
  CONFIRMED: 'Confirmada',
  CANCELLED: 'Cancelada',
};

/** The Spanish name of an appointment status; a status the app does not know is kept. */
export function appointmentStatusLabel(status: string): string {
  return labelOf(APPOINTMENT_LABELS, status);
}

export interface EncounterSection {
  key: TextField;
  label: string;
  text: string;
}

type TextField =
  | 'symptoms'
  | 'soapSubjective'
  | 'soapObjective'
  | 'soapAssessment'
  | 'soapPlan';

const SECTIONS: ReadonlyArray<readonly [TextField, string]> = [
  ['symptoms', 'Síntomas'],
  ['soapSubjective', 'Subjetivo'],
  ['soapObjective', 'Objetivo'],
  ['soapAssessment', 'Evaluación'],
  ['soapPlan', 'Plan'],
];

/**
 * The symptoms and the SOAP sections of an encounter that have text, in that order. The
 * text is clinical, so it is returned exactly as it was written.
 */
export function encounterSections(
  encounter: Pick<Encounter, TextField>,
): EncounterSection[] {
  return SECTIONS.flatMap(([key, label]) => {
    const text = encounter[key];
    return text !== null && text.trim() !== '' ? [{ key, label, text }] : [];
  });
}

/** Whether the API answered that the patient does not exist (or is not a simulated one). */
export function isPatientNotFound(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 404 &&
    error.code === 'PATIENT_NOT_FOUND'
  );
}
