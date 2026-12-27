import { diagnosisByCode } from '../encounters/diagnosis-catalog';

/** The levels of the risk, from none to the highest (docs/health-problems.md, "Risk"). */
export type RiskLevel = 'G0' | 'G1' | 'G2' | 'G3';

/** A chronic condition that counts towards the risk. */
export interface RiskCondition {
  code: string;
  name: string;
}

/** What `GET /patients/:patientId/risk` answers. */
export interface PatientRisk {
  level: RiskLevel;
  conditions: RiskCondition[];
}

/**
 * ASSUMPTION: the chronic conditions of the catalog, a practice choice and not
 * an official list. Acute, symptom and preventive codes never count.
 */
export const CHRONIC_CODES: ReadonlySet<string> = new Set([
  'E03.9', // hypothyroidism
  'E11.9', // type 2 diabetes
  'E66.9', // obesity
  'E78.5', // hyperlipidaemia
  'F32.0', // mild depressive episode
  'I10', // essential hypertension
  'I25.9', // chronic ischaemic heart disease
  'I50.9', // heart failure
  'J44.9', // chronic obstructive pulmonary disease
  'J45.9', // asthma
]);

/**
 * ASSUMPTION: a simplified practice rule, not the official MINSAL
 * stratification. One level per chronic condition, up to G3 from three.
 */
export function riskLevel(chronicConditions: number): RiskLevel {
  if (chronicConditions >= 3) return 'G3';
  if (chronicConditions === 2) return 'G2';
  if (chronicConditions === 1) return 'G1';
  return 'G0';
}

/**
 * The risk of a patient from the codes of its ACTIVE problems. A code counts
 * once, and a code outside the chronic set (or outside the catalog) never.
 */
export function patientRisk(
  activeProblems: readonly { code: string | null }[],
): PatientRisk {
  const counted = [
    ...new Set(
      activeProblems
        // One written by hand has no code, and so never counts.
        .flatMap(({ code }) => code ?? [])
        .filter((code) => CHRONIC_CODES.has(code)),
    ),
  ].sort();
  return {
    level: riskLevel(counted.length),
    conditions: counted.map((code) => ({
      code,
      name: diagnosisByCode(code)?.name ?? '',
    })),
  };
}
