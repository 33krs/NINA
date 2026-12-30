import { categoryOf, diagnosisByCode } from '../encounters/diagnosis-catalog';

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
 * ASSUMPTION: the chronic conditions, a practice choice and not an official
 * list, each by its CIE-10 category so every variant of it counts. Acute,
 * symptom and preventive codes never count.
 */
export const CHRONIC_CATEGORIES: ReadonlySet<string> = new Set([
  'E03', // hypothyroidism
  'E11', // type 2 diabetes
  'E66', // obesity
  'E78', // hyperlipidaemia
  'F32', // depressive episode
  'I10', // essential hypertension
  'I25', // chronic ischaemic heart disease
  'I50', // heart failure
  'J44', // chronic obstructive pulmonary disease
  'J45', // asthma
]);

/** In the category of hyperlipidaemia, but not one: low or unnamed lipoproteins. */
const NOT_CHRONIC: ReadonlySet<string> = new Set(['E78.6', 'E78.8', 'E78.9']);

const isChronic = (code: string) =>
  CHRONIC_CATEGORIES.has(categoryOf(code)) && !NOT_CHRONIC.has(code);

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
 * The risk of a patient from the codes of its ACTIVE problems. A condition
 * counts once, by the first of its codes, and one that is not chronic never.
 */
export function patientRisk(
  activeProblems: readonly { code: string | null }[],
): PatientRisk {
  const conditions = new Map<string, string>();
  // One written by hand has no code, and so never counts.
  for (const code of activeProblems
    .flatMap((problem) => problem.code ?? [])
    .sort())
    if (isChronic(code) && !conditions.has(categoryOf(code)))
      conditions.set(categoryOf(code), code);
  const counted = [...conditions.values()];
  return {
    level: riskLevel(counted.length),
    conditions: counted.map((code) => ({
      code,
      name: diagnosisByCode(code)?.name ?? '',
    })),
  };
}
