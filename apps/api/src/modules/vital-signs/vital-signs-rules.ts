import type { ValidationDetail } from '../../common/validation-exception';

/**
 * Pure rules for vital signs readings, shared by the DTO, the service, and the
 * response view.
 *
 * ASSUMPTION: every numeric range in this file is a placeholder chosen for a
 * training system and has NOT been confirmed by a clinical criterion. The
 * alert thresholds are adult values; children have different ones. Confirm
 * or replace them before relying on them (docs/vital-signs.md).
 */

export const TEMPERATURE_SITES = [
  'AXILLARY',
  'RECTAL',
  'ORAL',
  'TYMPANIC',
] as const;
export type TemperatureSiteValue = (typeof TEMPERATURE_SITES)[number];

export interface PlausibleRange {
  min: number;
  max: number;
  /** Decimal places accepted; 0 means an integer. */
  decimals: number;
}

/**
 * ASSUMPTION: plausibility limits. A value outside them is physically
 * implausible for a living patient and is refused with 400, so it never
 * reaches the database. They are wide on purpose: they catch typos and unit
 * mix-ups (pounds for kilograms), not abnormal values.
 */
export const PLAUSIBLE_RANGES = {
  weightKg: { min: 0.3, max: 350, decimals: 2 },
  heightCm: { min: 20, max: 250, decimals: 1 },
  headCircumferenceCm: { min: 20, max: 65, decimals: 1 },
  systolicMmHg: { min: 50, max: 300, decimals: 0 },
  diastolicMmHg: { min: 20, max: 200, decimals: 0 },
  heartRateBpm: { min: 20, max: 300, decimals: 0 },
  respiratoryRatePerMin: { min: 4, max: 80, decimals: 0 },
  temperatureC: { min: 30, max: 45, decimals: 1 },
  oxygenSaturationPct: { min: 50, max: 100, decimals: 0 },
  capillaryGlucoseMgDl: { min: 10, max: 1000, decimals: 0 },
  waistCm: { min: 40, max: 200, decimals: 1 },
  /** 0 is a measured "no pain", never the same as not recorded. */
  painScale: { min: 0, max: 10, decimals: 0 },
} as const satisfies Record<string, PlausibleRange>;

export type VitalSignField = keyof typeof PLAUSIBLE_RANGES;
export const VITAL_SIGN_FIELDS = Object.keys(
  PLAUSIBLE_RANGES,
) as VitalSignField[];

export type VitalSignValues = Partial<Record<VitalSignField, number | null>> & {
  temperatureSite?: TemperatureSiteValue | null;
};

const present = (value: unknown): boolean =>
  value !== undefined && value !== null;

/**
 * The rules that involve more than one field; the DTO checks each field on
 * its own. Each violation names the field the client should fix.
 */
export function crossFieldViolations(
  input: VitalSignValues,
): ValidationDetail[] {
  const violations: ValidationDetail[] = [];
  if (!VITAL_SIGN_FIELDS.some((field) => present(input[field])))
    violations.push({
      field: 'vitalSigns',
      message: 'at least one vital sign is required',
    });

  const systolic = input.systolicMmHg;
  const diastolic = input.diastolicMmHg;
  if (present(systolic) && !present(diastolic))
    violations.push({
      field: 'diastolicMmHg',
      message: 'diastolicMmHg is required with systolicMmHg',
    });
  else if (!present(systolic) && present(diastolic))
    violations.push({
      field: 'systolicMmHg',
      message: 'systolicMmHg is required with diastolicMmHg',
    });
  else if (present(systolic) && (systolic as number) <= (diastolic as number))
    violations.push({
      field: 'systolicMmHg',
      message: 'systolicMmHg must be greater than diastolicMmHg',
    });

  if (present(input.temperatureC) && !present(input.temperatureSite))
    violations.push({
      field: 'temperatureSite',
      message: 'temperatureSite is required with temperatureC',
    });
  else if (!present(input.temperatureC) && present(input.temperatureSite))
    violations.push({
      field: 'temperatureC',
      message: 'temperatureC is required with temperatureSite',
    });

  return violations;
}

export const VITAL_SIGN_ALERTS = [
  'HIGH_BLOOD_PRESSURE',
  'LOW_BLOOD_PRESSURE',
  'TACHYCARDIA',
  'BRADYCARDIA',
  'TACHYPNEA',
  'BRADYPNEA',
  'FEVER',
  'HYPOTHERMIA',
  'LOW_OXYGEN_SATURATION',
  'HYPOGLYCEMIA',
  'HYPERGLYCEMIA',
] as const;
export type VitalSignAlert = (typeof VITAL_SIGN_ALERTS)[number];

/**
 * ASSUMPTION: adult alert thresholds. A reading past one of them is still
 * stored; the alert only flags it. Each entry fires when its test is true.
 */
const ALERT_RULES: {
  alert: VitalSignAlert;
  test: (reading: VitalSignValues) => boolean;
}[] = [
  {
    alert: 'HIGH_BLOOD_PRESSURE',
    test: (r) => atLeast(r.systolicMmHg, 140) || atLeast(r.diastolicMmHg, 90),
  },
  { alert: 'LOW_BLOOD_PRESSURE', test: (r) => below(r.systolicMmHg, 90) },
  { alert: 'TACHYCARDIA', test: (r) => above(r.heartRateBpm, 100) },
  { alert: 'BRADYCARDIA', test: (r) => below(r.heartRateBpm, 50) },
  { alert: 'TACHYPNEA', test: (r) => above(r.respiratoryRatePerMin, 24) },
  { alert: 'BRADYPNEA', test: (r) => below(r.respiratoryRatePerMin, 10) },
  { alert: 'FEVER', test: (r) => atLeast(r.temperatureC, 38) },
  { alert: 'HYPOTHERMIA', test: (r) => below(r.temperatureC, 35) },
  {
    alert: 'LOW_OXYGEN_SATURATION',
    test: (r) => below(r.oxygenSaturationPct, 90),
  },
  { alert: 'HYPOGLYCEMIA', test: (r) => below(r.capillaryGlucoseMgDl, 70) },
  {
    alert: 'HYPERGLYCEMIA',
    test: (r) => atLeast(r.capillaryGlucoseMgDl, 200),
  },
];

function atLeast(value: number | null | undefined, limit: number): boolean {
  return typeof value === 'number' && value >= limit;
}
function above(value: number | null | undefined, limit: number): boolean {
  return typeof value === 'number' && value > limit;
}
function below(value: number | null | undefined, limit: number): boolean {
  return typeof value === 'number' && value < limit;
}

/** The alerts a reading raises, in the order of VITAL_SIGN_ALERTS. */
export function vitalSignAlerts(reading: VitalSignValues): VitalSignAlert[] {
  return ALERT_RULES.filter(({ test }) => test(reading)).map(
    ({ alert }) => alert,
  );
}

/** Weight over height squared, rounded to one decimal; null without both. */
export function bodyMassIndex(
  weightKg: number | null | undefined,
  heightCm: number | null | undefined,
): number | null {
  if (typeof weightKg !== 'number' || typeof heightCm !== 'number') return null;
  const meters = heightCm / 100;
  return Math.round((weightKg / (meters * meters)) * 10) / 10;
}
