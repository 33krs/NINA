import type { PatientListStatus } from './patient-status.ts';

/** Query parameters of GET /patients. */
export interface PatientListParams {
  search?: string;
  page?: number;
  /** Left out for the default, active patients. */
  status?: PatientListStatus;
}
/** Query parameters of the paginated patient resources. */
export interface PageParams {
  page?: number;
}
/** Query parameters of GET /appointments. */
export interface AppointmentRangeParams {
  /** Every professional when it is left out. */
  professionalId?: string;
  from: string;
  to: string;
}
const PATIENTS = ['patients'] as const;
const APPOINTMENTS = ['appointments'] as const;

const patientDetail = (id: string) => [...PATIENTS, id] as const;
const patientEncounters = (patientId: string) =>
  [...patientDetail(patientId), 'encounters'] as const;
const patientAppointments = (patientId: string) =>
  [...patientDetail(patientId), 'appointments'] as const;

/**
 * Every React Query key of the app, in one place. A patient's resources nest
 * under its detail key, so invalidating a patient refreshes all of its data.
 */
export const queryKeys = {
  accounts: {
    lists: () => ['accounts', 'list'] as const,
    list: (page: number) => ['accounts', 'list', page] as const,
  },
  patients: {
    all: PATIENTS,
    lists: () => [...PATIENTS, 'list'] as const,
    list: (params: PatientListParams) => [...PATIENTS, 'list', params] as const,
    detail: patientDetail,
  },
  encounters: {
    /** Every page of a patient's encounters: what a write to one of them refreshes. */
    all: patientEncounters,
    forPatient: (patientId: string, params: PageParams) =>
      [...patientEncounters(patientId), params] as const,
  },
  prescriptions: {
    /** Every page of a patient's prescriptions: what a new one refreshes. */
    all: (patientId: string) =>
      [...patientDetail(patientId), 'prescriptions'] as const,
    forPatient: (patientId: string, params: PageParams) =>
      [...patientDetail(patientId), 'prescriptions', params] as const,
  },
  medications: {
    /** The catalog: the same for every patient. */
    catalog: () => ['medications'] as const,
    /** The catalog as a paper registration reads it, dropped when it closes. */
    registration: () => ['medications', 'registration'] as const,
    depleted: () => ['medications', 'depleted'] as const,
  },
  pharmacy: {
    stock: () => ['pharmacy', 'stock'] as const,
    receptions: {
      all: ['pharmacy', 'receptions'] as const,
      list: (page: number) => ['pharmacy', 'receptions', 'list', page] as const,
      detail: (id: string) => ['pharmacy', 'receptions', 'detail', id] as const,
    },
    history: (path: string) => ['pharmacy', 'history', path] as const,
    calendar: {
      all: ['pharmacy', 'calendar'] as const,
      month: (month: string) => ['pharmacy', 'calendar', month] as const,
      /** The week of the agenda; a block or unblock refreshes it too. */
      week: (start: string) => ['pharmacy', 'calendar', 'week', start] as const,
    },
    report: (filters: string) => ['pharmacy', 'reports', filters] as const,
    orders: {
      all: ['pharmacy', 'orders'] as const,
      list: (path: string) => ['pharmacy', 'orders', 'list', path] as const,
      detail: (id: string) => ['pharmacy', 'orders', 'detail', id] as const,
    },
    movements: {
      all: ['pharmacy', 'movements'] as const,
      list: (path: string) => ['pharmacy', 'movements', 'list', path] as const,
      detail: (id: string) => ['pharmacy', 'movements', 'detail', id] as const,
    },
    dispatch: {
      /** The queue and each prescription opened from it. */
      all: ['pharmacy', 'dispatch'] as const,
      queue: (path: string) => ['pharmacy', 'dispatch', 'queue', path] as const,
      detail: (id: string) => ['pharmacy', 'dispatch', 'detail', id] as const,
      options: (id: string) => ['pharmacy', 'dispatch', 'options', id] as const,
      /** The mutation that dispatches a prescription. */
      send: (id: string) => ['pharmacy', 'dispatch', 'send', id] as const,
      /** The mutation that registers a paper prescription. */
      register: () => ['pharmacy', 'dispatch', 'register'] as const,
    },
    warehouses: () => ['pharmacy', 'warehouses'] as const,
    articles: () => ['pharmacy', 'articles'] as const,
  },
  diagnoses: {
    /** One search of the catalog: the same for every patient, so it is not under a patient. */
    search: (search: string) => ['diagnoses', search] as const,
  },
  vaccines: {
    catalog: () => ['vaccines'] as const,
  },
  immunizations: {
    /** Everything of them: the registered, the assigned and the calendar. */
    all: (patientId: string) =>
      [...patientDetail(patientId), 'immunizations'] as const,
    assigned: (patientId: string) =>
      [...patientDetail(patientId), 'immunizations', 'assigned'] as const,
    forPatient: (patientId: string, params: PageParams) =>
      [...patientDetail(patientId), 'immunizations', params] as const,
    /** The vaccination calendar: under the immunizations, so a new registration refreshes it. */
    schedule: (patientId: string) =>
      [...patientDetail(patientId), 'immunizations', 'schedule'] as const,
  },
  supervision: {
    /** The health supervision calendar: under the health controls, so a new record refreshes it. */
    calendar: (patientId: string) =>
      [
        ...patientDetail(patientId),
        'health-controls',
        'supervision-calendar',
      ] as const,
  },
  vitalSigns: {
    /** Every page of a patient's readings: what a new reading refreshes. */
    all: (patientId: string) =>
      [...patientDetail(patientId), 'vital-signs'] as const,
    forPatient: (patientId: string, params: PageParams) =>
      [...patientDetail(patientId), 'vital-signs', params] as const,
  },
  healthControls: {
    /** Every page of a patient's records: what a new record refreshes. */
    all: (patientId: string) =>
      [...patientDetail(patientId), 'health-controls'] as const,
    forPatient: (patientId: string, params: PageParams) =>
      [...patientDetail(patientId), 'health-controls', params] as const,
    /** The controls the patient is offered; apart, so a new record does not refetch it. */
    available: (patientId: string) =>
      [...patientDetail(patientId), 'health-controls-available'] as const,
  },
  background: (patientId: string) =>
    [...patientDetail(patientId), 'background'] as const,
  healthProblems: {
    /** Every page of a patient's problems: what adding or resolving one refreshes. */
    all: (patientId: string) =>
      [...patientDetail(patientId), 'health-problems'] as const,
    forPatient: (patientId: string, params: PageParams) =>
      [...patientDetail(patientId), 'health-problems', params] as const,
    /** The risk derived from the problems: under `all`, so it refreshes with them. */
    risk: (patientId: string) =>
      [...patientDetail(patientId), 'health-problems', 'risk'] as const,
    /** The GES guarantees of the active problems: under `all`, so they refresh with them. */
    ges: (patientId: string) =>
      [...patientDetail(patientId), 'health-problems', 'ges'] as const,
  },
  professionals: {
    all: ['professionals'] as const,
  },
  waitlist: {
    all: ['waitlist'] as const,
    of: (professionalId: string) => ['waitlist', professionalId] as const,
  },
  appointments: {
    all: APPOINTMENTS,
    range: (params: AppointmentRangeParams) =>
      [...APPOINTMENTS, params] as const,
    /** Every page of a patient's appointments: what a new encounter refreshes. */
    ofPatient: patientAppointments,
    forPatient: (patientId: string, params: PageParams) =>
      [...patientAppointments(patientId), params] as const,
    /** The nearest ones still to come, read across pages. */
    upcoming: (patientId: string) =>
      [...patientAppointments(patientId), 'upcoming'] as const,
  },
} as const;
