import type { ValidationDetail } from '../common/validation-exception';

/**
 * How a patient is identified (docs/patient-identification.md), as in the
 * RAYEN admission: with a RUN, or without one as a newborn (by the mother) or
 * as a foreigner (by a foreign document). The database enforces the same
 * pairing with Patient_identification_check; this answers with a clear 400.
 */
export const IDENTIFICATION_TYPES = [
  'RUN',
  'NEWBORN_NO_RUN',
  'FOREIGN_NO_RUN',
] as const;
export type IdentificationTypeValue = (typeof IDENTIFICATION_TYPES)[number];

/** ASSUMPTION: the values to confirm against the registry NINA imitates. */
export const SEXES = ['FEMALE', 'MALE', 'INDETERMINATE'] as const;
export type SexValue = (typeof SEXES)[number];

export const FOREIGN_DOCUMENT_MAX_LENGTH = 30;

export interface IdentificationInput {
  identificationType: IdentificationTypeValue;
  rut?: string;
  motherId?: string;
  foreignDocumentNumber?: string;
  foreignDocumentCountry?: string;
}

const FIELDS = [
  'rut',
  'motherId',
  'foreignDocumentNumber',
  'foreignDocumentCountry',
] as const;

/** The identifier fields each type requires; every other one it forbids. */
const REQUIRED: Record<IdentificationTypeValue, readonly string[]> = {
  RUN: ['rut'],
  NEWBORN_NO_RUN: ['motherId'],
  FOREIGN_NO_RUN: ['foreignDocumentNumber', 'foreignDocumentCountry'],
};

/** Trims the foreign document, so what is checked is what is stored. */
export function normalizeIdentification<T extends IdentificationInput>(
  input: T,
): T {
  return input.foreignDocumentNumber === undefined
    ? input
    : { ...input, foreignDocumentNumber: input.foreignDocumentNumber.trim() };
}

/** Each identifier field that is missing for the type, present against it, or malformed. */
export function identificationViolations(
  input: IdentificationInput,
): ValidationDetail[] {
  const required = REQUIRED[input.identificationType];
  const violations: ValidationDetail[] = [];
  for (const field of FIELDS) {
    const present = input[field] !== undefined;
    if (required.includes(field) && !present)
      violations.push({
        field,
        message: `${field} is required for a ${input.identificationType} patient`,
      });
    else if (!required.includes(field) && present)
      violations.push({
        field,
        message: `${field} must be absent for a ${input.identificationType} patient`,
      });
    else if (
      field === 'foreignDocumentNumber' &&
      present &&
      (input.foreignDocumentNumber === '' ||
        (input.foreignDocumentNumber as string).length >
          FOREIGN_DOCUMENT_MAX_LENGTH)
    )
      violations.push({
        field,
        message: `foreignDocumentNumber must have 1 to ${FOREIGN_DOCUMENT_MAX_LENGTH} characters`,
      });
  }
  return violations;
}
