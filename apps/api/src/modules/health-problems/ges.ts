import { categoryOf, diagnosisByCode } from '../encounters/diagnosis-catalog';

/** A guarantee of a patient: the problem it comes from and the GES problem it matches. */
export interface GesGuarantee {
  code: string;
  name: string;
  gesProblem: string;
}

interface GesProblem {
  /** The GES problem the diagnosis belongs to. */
  gesProblem: string;
  /** The first age, in full years, the guarantee applies to; 0 when no limit is modeled. */
  fromAge: number;
}

/**
 * ASSUMPTION: a practice subset of the GES problems (Garantías Explícitas en
 * Salud), NOT the official list, and without the GES numbers. The names
 * paraphrase the decree; only the conditions the sources found confirm are mapped,
 * each by its CIE-10 category, so every variant of it counts
 * (docs/health-problems.md, "GES"). Asthma and COPD are left out because their
 * criteria could not be confirmed. Every other code has no guarantee.
 */
export const GES_PROBLEMS: ReadonlyMap<string, GesProblem> = new Map([
  [
    'E03',
    {
      gesProblem: 'Hipotiroidismo en personas de 15 años y más',
      fromAge: 15,
    },
  ],
  [
    'E11',
    // No age limit is modeled for type 2 diabetes.
    { gesProblem: 'Diabetes mellitus tipo 2', fromAge: 0 },
  ],
  [
    'F32',
    { gesProblem: 'Depresión en personas de 15 años y más', fromAge: 15 },
  ],
  [
    'I10',
    {
      gesProblem:
        'Hipertensión arterial primaria o esencial en personas de 15 años y más',
      fromAge: 15,
    },
  ],
  [
    'J18',
    // ASSUMPTION: the practice is primary care, so the pneumonia is outpatient.
    {
      gesProblem:
        'Neumonía adquirida en la comunidad de manejo ambulatorio en personas de 65 años y más',
      fromAge: 65,
    },
  ],
]);

/**
 * The ones of the list above that are followed for life. ASSUMPTION: an acute
 * illness (the pneumonia) and depression are not counted as chronic.
 */
export const CHRONIC_GES_CATEGORIES: readonly string[] = ['E03', 'E11', 'I10'];

/** The GES problem a diagnosis matches at an age, or null when it has no guarantee. */
export function gesProblemFor(code: string, ageYears: number): string | null {
  const found = GES_PROBLEMS.get(categoryOf(code));
  if (!found || ageYears < 0 || ageYears < found.fromAge) return null;
  return found.gesProblem;
}

/**
 * The guarantees of a patient of this age from the codes of its ACTIVE
 * problems, ordered by code. A code counts once.
 */
export function gesGuarantees(
  activeProblems: readonly { code: string | null }[],
  ageYears: number,
): GesGuarantee[] {
  // One written by hand has no code, and so no guarantee.
  return [...new Set(activeProblems.flatMap(({ code }) => code ?? []))]
    .sort()
    .flatMap((code) => {
      const gesProblem = gesProblemFor(code, ageYears);
      return gesProblem
        ? [{ code, name: diagnosisByCode(code)?.name ?? '', gesProblem }]
        : [];
    });
}
