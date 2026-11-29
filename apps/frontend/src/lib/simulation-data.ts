export interface SimulatedPatient {
  readonly id: string;
  readonly firstName: string;
  readonly lastName: string;
}
export interface SimulatedImmunization {
  readonly patientId: string;
  readonly vaccineCode: string;
  readonly dateAdministered: string;
  readonly kind: 'simulation';
}
export class InvalidSimulationDataError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36 && UUID.test(value);
}

export function isValidVaccineCode(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 120 &&
    value.trim().length > 0 &&
    ![...value].some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    )
  );
}

export function isValidAdministrationDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/** Reject the whole response unless it is explicitly marked as simulation. */
export function parseSimulatedPatients(value: unknown): SimulatedPatient[] {
  if (
    !object(value) ||
    value.kind !== 'simulation' ||
    !Array.isArray(value.patients)
  )
    throw new InvalidSimulationDataError();
  return value.patients.map((patient: unknown) => {
    if (
      !object(patient) ||
      !identifier(patient.id) ||
      typeof patient.firstName !== 'string' ||
      typeof patient.lastName !== 'string'
    )
      throw new InvalidSimulationDataError();
    return {
      id: patient.id,
      firstName: patient.firstName,
      lastName: patient.lastName,
    };
  });
}

/** Never display a record for a different patient or without the simulation label. */
export function parseSimulatedImmunizations(
  value: unknown,
  patientId: string,
): SimulatedImmunization[] {
  if (
    !identifier(patientId) ||
    !object(value) ||
    value.kind !== 'simulation' ||
    !Array.isArray(value.immunizations)
  )
    throw new InvalidSimulationDataError();
  return value.immunizations.map((record: unknown) => {
    if (
      !object(record) ||
      record.patientId !== patientId ||
      record.kind !== 'simulation' ||
      !isValidVaccineCode(record.vaccineCode) ||
      !isValidAdministrationDate(record.dateAdministered)
    )
      throw new InvalidSimulationDataError();
    return {
      patientId,
      vaccineCode: record.vaccineCode,
      dateAdministered: record.dateAdministered,
      kind: 'simulation',
    };
  });
}
