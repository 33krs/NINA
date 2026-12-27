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
export const MOTHER_NAME_MAX_LENGTH = 200;
export const MOTHER_RUT_MAX_LENGTH = 20;

export interface IdentificationInput {
  identificationType: IdentificationTypeValue;
  rut?: string;
  motherId?: string;
  /** A mother who is not a patient, by name and RUT together. */
  motherName?: string;
  motherRut?: string;
  foreignDocumentNumber?: string;
  foreignDocumentCountry?: string;
}

const FIELDS = [
  'rut',
  'motherId',
  'motherName',
  'motherRut',
  'foreignDocumentNumber',
  'foreignDocumentCountry',
] as const;

/**
 * The identifier fields a patient requires; every other one it forbids. A
 * newborn has its mother linked, or written by hand when she is not a patient.
 */
function requiredFields(input: IdentificationInput): readonly string[] {
  if (input.identificationType === 'RUN') return ['rut'];
  if (input.identificationType === 'FOREIGN_NO_RUN')
    return ['foreignDocumentNumber', 'foreignDocumentCountry'];
  return input.motherId === undefined &&
    (input.motherName !== undefined || input.motherRut !== undefined)
    ? ['motherName', 'motherRut']
    : ['motherId'];
}

const LENGTHS: Partial<Record<(typeof FIELDS)[number], number>> = {
  motherName: MOTHER_NAME_MAX_LENGTH,
  motherRut: MOTHER_RUT_MAX_LENGTH,
  foreignDocumentNumber: FOREIGN_DOCUMENT_MAX_LENGTH,
};

/** Trims the texts, so what is checked is what is stored. */
export function normalizeIdentification<T extends IdentificationInput>(
  input: T,
): T {
  const trimmed = { ...input };
  for (const field of Object.keys(LENGTHS) as (keyof typeof LENGTHS)[])
    if (input[field] !== undefined)
      Object.assign(trimmed, { [field]: input[field].trim() });
  return trimmed;
}

/** Each identifier field that is missing for the type, present against it, or malformed. */
export function identificationViolations(
  input: IdentificationInput,
): ValidationDetail[] {
  const required = requiredFields(input);
  const violations: ValidationDetail[] = [];
  for (const field of FIELDS) {
    const value = input[field];
    const present = value !== undefined;
    const longest = LENGTHS[field];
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
      longest !== undefined &&
      present &&
      (value === '' || value.length > longest)
    )
      violations.push({
        field,
        message: `${field} must have 1 to ${longest} characters`,
      });
  }
  return violations;
}
