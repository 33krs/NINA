/** Identifier of the payload shape documented in docs/rni-payload.md. */
export const RNI_PAYLOAD_SCHEMA = 'nina.rni-simulated/v1';
/** The shape for a patient without RUN (docs/rni-payload.md, version 2). */
export const RNI_PAYLOAD_SCHEMA_V2 = 'nina.rni-simulated/v2';

export interface RniImmunizationSource {
  id: string;
  vaccineCode: string;
  dateAdministered: string;
}

export interface RniPatientSource {
  id: string;
  rut: string | null;
  firstName: string;
  lastName: string;
  dateOfBirth: Date;
  identificationType: 'RUN' | 'NEWBORN_NO_RUN' | 'FOREIGN_NO_RUN';
  motherId: string | null;
  motherName: string | null;
  motherRut: string | null;
  foreignDocumentNumber: string | null;
  foreignDocumentCountry: string | null;
}

interface PayloadPatientBase {
  id: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
}

export interface RniPayload {
  schema: typeof RNI_PAYLOAD_SCHEMA;
  simulated: true;
  immunization: RniImmunizationSource;
  patient: PayloadPatientBase & { run: string };
}

export type RniIdentification =
  | { type: 'NEWBORN_NO_RUN'; motherId: string }
  | { type: 'NEWBORN_NO_RUN'; motherName: string; motherRut: string }
  | { type: 'FOREIGN_NO_RUN'; documentNumber: string; documentCountry: string };

export interface RniPayloadV2 {
  schema: typeof RNI_PAYLOAD_SCHEMA_V2;
  simulated: true;
  immunization: RniImmunizationSource;
  patient: PayloadPatientBase & { identification: RniIdentification };
}

function identificationOf(patient: RniPatientSource): RniIdentification {
  if (patient.identificationType === 'NEWBORN_NO_RUN' && patient.motherId)
    return { type: 'NEWBORN_NO_RUN', motherId: patient.motherId };
  if (
    patient.identificationType === 'NEWBORN_NO_RUN' &&
    patient.motherName &&
    patient.motherRut
  )
    return {
      type: 'NEWBORN_NO_RUN',
      motherName: patient.motherName,
      motherRut: patient.motherRut,
    };
  if (
    patient.identificationType === 'FOREIGN_NO_RUN' &&
    patient.foreignDocumentNumber &&
    patient.foreignDocumentCountry
  )
    return {
      type: 'FOREIGN_NO_RUN',
      documentNumber: patient.foreignDocumentNumber,
      documentCountry: patient.foreignDocumentCountry,
    };
  // The database pairs each type with its identifier, so this is unreachable
  // for a stored patient; it refuses rather than building a partial payload.
  throw new Error(
    `Patient ${patient.id} lacks the identifier of ${patient.identificationType}`,
  );
}

/**
 * Builds NINA's own training structure, shaped like a national immunization
 * registry report. It claims no conformance with the real RNI and is never sent
 * anywhere. The result is a snapshot: it copies every value it reads.
 *
 * A patient with a RUN gets version 1, exactly as before patients without RUN
 * existed; a patient without RUN gets version 2, identified instead.
 */
export function buildRniPayload(
  immunization: RniImmunizationSource,
  patient: RniPatientSource,
): RniPayload | RniPayloadV2 {
  const base = {
    simulated: true as const,
    immunization: {
      id: immunization.id,
      vaccineCode: immunization.vaccineCode,
      dateAdministered: immunization.dateAdministered,
    },
  };
  const person = {
    id: patient.id,
    firstName: patient.firstName,
    lastName: patient.lastName,
    dateOfBirth: patient.dateOfBirth.toISOString().slice(0, 10),
  };
  if (patient.identificationType === 'RUN') {
    if (!patient.rut)
      throw new Error(`Patient ${patient.id} is a RUN patient without a RUT`);
    return {
      schema: RNI_PAYLOAD_SCHEMA,
      ...base,
      patient: {
        id: person.id,
        run: patient.rut,
        firstName: person.firstName,
        lastName: person.lastName,
        dateOfBirth: person.dateOfBirth,
      },
    };
  }
  return {
    schema: RNI_PAYLOAD_SCHEMA_V2,
    ...base,
    patient: {
      id: person.id,
      identification: identificationOf(patient),
      firstName: person.firstName,
      lastName: person.lastName,
      dateOfBirth: person.dateOfBirth,
    },
  };
}
