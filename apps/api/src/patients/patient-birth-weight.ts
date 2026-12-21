/**
 * A patient's birth weight (docs/patient-birth-weight.md): whole grams.
 * Optional; patients created before it was recorded keep null. ASSUMPTION: the
 * accepted range, enforced by the DTOs and by Patient_birthWeight_check.
 */
export const BIRTH_WEIGHT_GRAMS_MIN = 200;
export const BIRTH_WEIGHT_GRAMS_MAX = 7000;
