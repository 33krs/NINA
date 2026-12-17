/** Which patients a list shows: the active ones unless asked otherwise. */
export const PATIENT_LIST_STATUSES = ['ACTIVE', 'PASSIVE', 'ALL'] as const;
export type PatientListStatus = (typeof PATIENT_LIST_STATUSES)[number];
