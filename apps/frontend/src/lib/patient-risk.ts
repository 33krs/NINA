import { patientDetailPath } from './patient-record.ts';

/** A chronic condition that counts towards the risk. */
export interface RiskCondition {
  code: string;
  name: string;
}

/**
 * The risk of a patient, as GET /patients/:id/risk answers it
 * (docs/health-problems.md, "Risk"): a practice rule over the active problems,
 * not the official stratification.
 */
export interface PatientRisk {
  level: 'G0' | 'G1' | 'G2' | 'G3';
  conditions: RiskCondition[];
}

export const patientRiskPath = (id: string) => `${patientDetailPath(id)}/risk`;

/** One line for the sheet: the level, how many conditions it comes from, and which. */
export function riskSummary({ level, conditions }: PatientRisk): string {
  if (conditions.length === 0)
    return `Riesgo ${level} · Sin condiciones crónicas activas`;
  const names = conditions.map(({ code, name }) => name || code).join(', ');
  const count =
    level === 'G3'
      ? '3 o más condiciones crónicas activas'
      : conditions.length === 1
        ? '1 condición crónica activa'
        : `${conditions.length} condiciones crónicas activas`;
  return `Riesgo ${level} · ${count}: ${names}`;
}

/** What to tell the user when the risk cannot be read. */
export function riskFailureMessage(): string {
  return 'No se pudo cargar el riesgo.';
}
