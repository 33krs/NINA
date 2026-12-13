/** Identifier of the payload shape documented in docs/rni-payload.md. */
export const RNI_PAYLOAD_SCHEMA = 'nina.rni-simulated/v1';

export interface RniImmunizationSource {
  id: string;
  vaccineCode: string;
  dateAdministered: string;
}

export interface RniPatientSource {
  id: string;
  rut: string;
  firstName: string;
  lastName: string;
  dateOfBirth: Date;
}

export interface RniPayload {
  schema: typeof RNI_PAYLOAD_SCHEMA;
  simulated: true;
  immunization: RniImmunizationSource;
  patient: {
    id: string;
    run: string;
    firstName: string;
    lastName: string;
    dateOfBirth: string;
  };
}

/**
 * Builds NINA's own training structure, shaped like a national immunization
 * registry report. It claims no conformance with the real RNI and is never sent
 * anywhere. The result is a snapshot: it copies every value it reads.
 */
export function buildRniPayload(
  immunization: RniImmunizationSource,
  patient: RniPatientSource,
): RniPayload {
  return {
    schema: RNI_PAYLOAD_SCHEMA,
    simulated: true,
    immunization: {
      id: immunization.id,
      vaccineCode: immunization.vaccineCode,
      dateAdministered: immunization.dateAdministered,
    },
    patient: {
      id: patient.id,
      run: patient.rut,
      firstName: patient.firstName,
      lastName: patient.lastName,
      dateOfBirth: patient.dateOfBirth.toISOString().slice(0, 10),
    },
  };
}
