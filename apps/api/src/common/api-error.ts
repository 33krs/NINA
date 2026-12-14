/**
 * Stable, client-facing error codes for the domain errors that HTTP routes can
 * raise. A published code never changes meaning; clients may branch on it.
 * Errors without a code of their own get one derived from their HTTP status.
 */
export const ApiErrorCode = {
  PATIENT_NOT_FOUND: 'PATIENT_NOT_FOUND',
  FAMILY_NOT_FOUND: 'FAMILY_NOT_FOUND',
  INVALID_FAMILY_REFERENCE: 'INVALID_FAMILY_REFERENCE',
  PATIENT_RUT_TAKEN: 'PATIENT_RUT_TAKEN',
  APPOINTMENT_NOT_FOUND: 'APPOINTMENT_NOT_FOUND',
  ENCOUNTER_NOT_FOUND: 'ENCOUNTER_NOT_FOUND',
  ENCOUNTER_COMPLETED: 'ENCOUNTER_COMPLETED',
  ENCOUNTER_ALREADY_RECORDED: 'ENCOUNTER_ALREADY_RECORDED',
  APPOINTMENT_CANCELLED: 'APPOINTMENT_CANCELLED',
  ODONTOGRAM_NOT_FOUND: 'ODONTOGRAM_NOT_FOUND',
  ODONTOGRAM_VERSION_CONFLICT: 'ODONTOGRAM_VERSION_CONFLICT',
  INVALID_TIME_RANGE: 'INVALID_TIME_RANGE',
  INVALID_APPOINTMENT_RANGE: 'INVALID_APPOINTMENT_RANGE',
  INVALID_TEETH_STATES: 'INVALID_TEETH_STATES',
  INVALID_HISTORY_LIMIT: 'INVALID_HISTORY_LIMIT',
  INVALID_BEFORE_VERSION: 'INVALID_BEFORE_VERSION',
  APPOINTMENT_SLOT_BEING_RESERVED: 'APPOINTMENT_SLOT_BEING_RESERVED',
  APPOINTMENT_SLOT_TAKEN: 'APPOINTMENT_SLOT_TAKEN',
  APPOINTMENT_RESERVATION_FAILED: 'APPOINTMENT_RESERVATION_FAILED',
  RESERVATION_SERVICE_UNAVAILABLE: 'RESERVATION_SERVICE_UNAVAILABLE',
} as const;

export type ApiErrorCodeValue =
  (typeof ApiErrorCode)[keyof typeof ApiErrorCode];

/** The shape the error filter accepts for an explicit code: at most 64 characters. */
export const API_ERROR_CODE_FORMAT = /^[A-Z][A-Z0-9_]{0,63}$/;

/** Body for a Nest `HttpException` that declares its own stable code. */
export function apiError(
  code: ApiErrorCodeValue,
  message: string,
): { code: ApiErrorCodeValue; message: string } {
  return { code, message };
}
