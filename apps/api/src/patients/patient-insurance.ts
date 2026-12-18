import type { ValidationDetail } from '../common/validation-exception';

/**
 * A patient's previsión (docs/patient-insurance.md), required by the RAYEN
 * admission. ASSUMPTION: these values, from FONASA's public classification;
 * the RAYEN manual names the field but not its list.
 */
export const HEALTH_INSURANCES = [
  'FONASA',
  'ISAPRE',
  'CAPREDENA',
  'DIPRECA',
  'NONE',
] as const;
export type HealthInsuranceValue = (typeof HEALTH_INSURANCES)[number];

/** FONASA's income tiers. Only a FONASA patient has one. */
export const FONASA_TIERS = ['A', 'B', 'C', 'D'] as const;
export type FonasaTierValue = (typeof FONASA_TIERS)[number];

export interface InsuranceInput {
  healthInsurance: HealthInsuranceValue;
  fonasaTier?: FonasaTierValue;
}

const article = (word: string) => (/^[AEIOU]/.test(word) ? 'an' : 'a');

/**
 * The tier is required for FONASA and absent for every other previsión. The
 * database enforces the same pairing with Patient_fonasaTier_check; this
 * answers with a clear 400.
 */
export function insuranceViolations({
  healthInsurance,
  fonasaTier,
}: InsuranceInput): ValidationDetail[] {
  const fonasa = healthInsurance === 'FONASA';
  if (fonasa && fonasaTier === undefined)
    return [
      {
        field: 'fonasaTier',
        message: 'fonasaTier is required for a FONASA patient',
      },
    ];
  if (!fonasa && fonasaTier !== undefined)
    return [
      {
        field: 'fonasaTier',
        message: `fonasaTier must be absent for ${article(healthInsurance)} ${healthInsurance} patient`,
      },
    ];
  return [];
}

/**
 * The previsión fields an edit writes. A tier only travels with its previsión,
 * so it is never checked against a stored value that a concurrent edit could
 * change; leaving FONASA clears the tier.
 */
export function insuranceEdit(input: {
  healthInsurance?: HealthInsuranceValue;
  fonasaTier?: FonasaTierValue;
}):
  | { violations: ValidationDetail[] }
  | {
      violations: [];
      data: {
        healthInsurance?: HealthInsuranceValue;
        fonasaTier?: FonasaTierValue | null;
      };
    } {
  const { healthInsurance, fonasaTier } = input;
  if (healthInsurance === undefined)
    return fonasaTier === undefined
      ? { violations: [], data: {} }
      : {
          violations: [
            {
              field: 'fonasaTier',
              message: 'fonasaTier must be sent together with healthInsurance',
            },
          ],
        };
  const violations = insuranceViolations({ healthInsurance, fonasaTier });
  if (violations.length) return { violations };
  return {
    violations: [],
    data: { healthInsurance, fonasaTier: fonasaTier ?? null },
  };
}
