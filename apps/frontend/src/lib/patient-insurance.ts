/**
 * A patient's previsión, as the API records it (docs/patient-insurance.md).
 * ASSUMPTION, as in the API: the list of values.
 */
export type HealthInsurance =
  'FONASA' | 'ISAPRE' | 'CAPREDENA' | 'DIPRECA' | 'NONE';

/** FONASA's income tier; only a FONASA patient has one. */
export type FonasaTier = 'A' | 'B' | 'C' | 'D';

export const HEALTH_INSURANCE_OPTIONS: ReadonlyArray<{
  value: HealthInsurance;
  label: string;
}> = [
  { value: 'FONASA', label: 'FONASA' },
  { value: 'ISAPRE', label: 'ISAPRE' },
  { value: 'CAPREDENA', label: 'CAPREDENA' },
  { value: 'DIPRECA', label: 'DIPRECA' },
  { value: 'NONE', label: 'Sin previsión (particular)' },
];

export const FONASA_TIER_OPTIONS: ReadonlyArray<{
  value: FonasaTier;
  label: string;
}> = [
  { value: 'A', label: 'Tramo A' },
  { value: 'B', label: 'Tramo B' },
  { value: 'C', label: 'Tramo C' },
  { value: 'D', label: 'Tramo D' },
];

/** Both null for a patient created before the previsión was recorded. */
export interface PatientInsurance {
  healthInsurance: HealthInsurance | null;
  fonasaTier: FonasaTier | null;
}

/** The previsión as the sheet shows it, for example "FONASA tramo B". */
export function insuranceLabel({
  healthInsurance,
  fonasaTier,
}: PatientInsurance): string {
  const label = HEALTH_INSURANCE_OPTIONS.find(
    (option) => option.value === healthInsurance,
  )?.label;
  if (!label) return 'Sin registrar';
  return healthInsurance === 'FONASA' && fonasaTier
    ? `${label} tramo ${fonasaTier}`
    : label;
}

/** What the create form sends: the tier only with FONASA. */
export type InsuranceInput =
  | { healthInsurance: 'FONASA'; fonasaTier: FonasaTier }
  | { healthInsurance: Exclude<HealthInsurance, 'FONASA'> };

/**
 * The previsión chosen in the create form, or the message of each field that
 * is missing. A tier left chosen after switching away from FONASA is dropped.
 */
export function validateInsurance(values: {
  healthInsurance?: string;
  fonasaTier?: string;
}):
  | { input: InsuranceInput; errors: Record<string, never> }
  | { errors: { healthInsurance?: string; fonasaTier?: string } } {
  const healthInsurance = HEALTH_INSURANCE_OPTIONS.find(
    (option) => option.value === values.healthInsurance,
  )?.value;
  if (!healthInsurance)
    return { errors: { healthInsurance: 'Elige la previsión.' } };
  if (healthInsurance !== 'FONASA')
    return { input: { healthInsurance }, errors: {} };
  const fonasaTier = FONASA_TIER_OPTIONS.find(
    (option) => option.value === values.fonasaTier,
  )?.value;
  return fonasaTier
    ? { input: { healthInsurance, fonasaTier }, errors: {} }
    : { errors: { fonasaTier: 'Elige el tramo de FONASA.' } };
}
