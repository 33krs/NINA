/**
 * A patient's birth weight and the class derived from it
 * (docs/patient-birth-weight.md). ASSUMPTION, as in the API: the accepted range
 * is 200 to 7000 g. Very low (under 1500 g) and low (under 2500 g) are the
 * cutoffs of Tabla III-9 of the Norma Técnica N° 218; macrosomia from 4000 g is
 * a generic definition. The 1500 g cutoff also decides the corrected age class
 * (patient-gestation.ts).
 */

/** Null for a patient created before the birth weight was recorded. */
export interface PatientBirthWeight {
  birthWeightGrams?: number | null;
}

export const BIRTH_WEIGHT_GRAMS_MIN = 200;
export const BIRTH_WEIGHT_GRAMS_MAX = 7000;
const VERY_LOW_BELOW_GRAMS = 1500;
const LOW_BELOW_GRAMS = 2500;
const MACROSOMIA_FROM_GRAMS = 4000;

export type BirthWeightClass = 'VERY_LOW' | 'LOW' | 'USUAL' | 'MACROSOMIA';

/** Derived, never stored; null when the weight is not recorded. */
export function birthWeightClass(
  grams: number | null | undefined,
): BirthWeightClass | null {
  if (grams == null) return null;
  if (grams < VERY_LOW_BELOW_GRAMS) return 'VERY_LOW';
  if (grams < LOW_BELOW_GRAMS) return 'LOW';
  if (grams >= MACROSOMIA_FROM_GRAMS) return 'MACROSOMIA';
  return 'USUAL';
}

const CLASS_SUFFIX: Record<BirthWeightClass, string> = {
  VERY_LOW: ', muy bajo peso',
  LOW: ', bajo peso',
  USUAL: '',
  MACROSOMIA: ', macrosomía',
};

/** The birth weight as the sheet shows it, for example "2350 g, bajo peso". */
export function birthWeightLabel({
  birthWeightGrams: grams,
}: PatientBirthWeight): string {
  const weightClass = birthWeightClass(grams);
  return weightClass === null
    ? 'Sin registrar'
    : `${grams} g${CLASS_SUFFIX[weightClass]}`;
}

/** What the create form sends: the grams, or nothing. */
export type BirthWeightInput =
  { birthWeightGrams: number } | Record<string, never>;

export interface BirthWeightErrors {
  birthWeightGrams?: string;
}

const INTEGER = /^\d+$/;

/**
 * The birth weight typed in the create form. Blank means not recorded;
 * otherwise a whole number of grams in the API's range.
 */
export function validateBirthWeight(values: {
  birthWeightGrams?: string;
}):
  | { input: BirthWeightInput; errors: Record<string, never> }
  | { errors: BirthWeightErrors } {
  const text = (values.birthWeightGrams ?? '').trim();
  if (!text) return { input: {}, errors: {} };
  const grams = INTEGER.test(text) ? Number(text) : NaN;
  return grams >= BIRTH_WEIGHT_GRAMS_MIN && grams <= BIRTH_WEIGHT_GRAMS_MAX
    ? { input: { birthWeightGrams: grams }, errors: {} }
    : {
        errors: {
          birthWeightGrams: `El peso es un número entero de gramos, de ${BIRTH_WEIGHT_GRAMS_MIN} a ${BIRTH_WEIGHT_GRAMS_MAX}.`,
        },
      };
}
