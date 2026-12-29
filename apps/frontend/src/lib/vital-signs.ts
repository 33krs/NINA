import { ApiError, SubmissionUnconfirmedError } from './api-client.ts';
import { isPassiveRefusal, PASSIVE_REFUSAL_MESSAGE } from './patient-status.ts';
import { patientDetailPath } from './patient-record.ts';
import { isYoungerThan } from './patients.ts';
import type { PageParams } from './query-keys.ts';

export type TemperatureSite = 'AXILLARY' | 'RECTAL' | 'ORAL' | 'TYMPANIC';

export const TEMPERATURE_SITES: ReadonlyArray<{
  value: TemperatureSite;
  label: string;
}> = [
  { value: 'AXILLARY', label: 'axilar' },
  { value: 'RECTAL', label: 'rectal' },
  { value: 'ORAL', label: 'oral' },
  { value: 'TYMPANIC', label: 'timpánica' },
];

/**
 * The numeric signs, with their plausible ranges. They mirror
 * apps/api/src/modules/vital-signs/vital-signs-rules.ts so the form answers at
 * once; the API stays the one that decides. ASSUMPTION: like there, these
 * ranges are placeholders not confirmed by a clinical criterion.
 */
export const VITAL_SIGN_FIELDS = [
  {
    field: 'systolicMmHg',
    label: 'Presión sistólica',
    unit: 'mmHg',
    min: 50,
    max: 300,
    decimals: 0,
  },
  {
    field: 'diastolicMmHg',
    label: 'Presión diastólica',
    unit: 'mmHg',
    min: 20,
    max: 200,
    decimals: 0,
  },
  {
    field: 'heartRateBpm',
    label: 'Frecuencia cardíaca',
    unit: 'lpm',
    min: 20,
    max: 300,
    decimals: 0,
  },
  {
    field: 'respiratoryRatePerMin',
    label: 'Frecuencia respiratoria',
    unit: 'rpm',
    min: 4,
    max: 80,
    decimals: 0,
  },
  {
    field: 'temperatureC',
    label: 'Temperatura',
    unit: '°C',
    min: 30,
    max: 45,
    decimals: 1,
  },
  {
    field: 'oxygenSaturationPct',
    label: 'Saturación de oxígeno',
    unit: '%',
    min: 50,
    max: 100,
    decimals: 0,
  },
  {
    field: 'capillaryGlucoseMgDl',
    label: 'Hemoglucotest',
    unit: 'mg/dL',
    min: 10,
    max: 1000,
    decimals: 0,
  },
  {
    field: 'weightKg',
    label: 'Peso',
    unit: 'kg',
    min: 0.3,
    max: 350,
    decimals: 2,
  },
  {
    field: 'heightCm',
    label: 'Talla',
    unit: 'cm',
    min: 20,
    max: 250,
    decimals: 1,
  },
  {
    field: 'headCircumferenceCm',
    label: 'Perímetro craneano',
    unit: 'cm',
    min: 20,
    max: 65,
    decimals: 1,
  },
  {
    field: 'waistCm',
    label: 'Circunferencia de cintura',
    unit: 'cm',
    min: 40,
    max: 200,
    decimals: 1,
  },
  {
    field: 'painScale',
    label: 'Dolor',
    unit: 'de 0 a 10',
    min: 0,
    max: 10,
    decimals: 0,
  },
] as const;

export type VitalSignField = (typeof VITAL_SIGN_FIELDS)[number]['field'];

/** One row of GET /patients/:id/vital-signs: the stored reading plus its derived BMI and alerts. */
export type VitalSignsReading = {
  id: string;
  patientId: string;
  encounterId: string | null;
  recordedById: string;
  /** ISO 8601 instant. */
  recordedAt: string;
  temperatureSite: TemperatureSite | null;
  bmi: number | null;
  alerts: string[];
} & Record<VitalSignField, number | null>;

/** What the form collects: each sign as the text written, and the site. */
export type VitalSignsFormValues = Record<VitalSignField, string> & {
  temperatureSite: TemperatureSite | '';
};

export type VitalSignsFormErrors = Partial<
  Record<VitalSignField | 'temperatureSite' | 'form', string>
>;

/** The body of POST /patients/:id/vital-signs: only the signs written. */
export type VitalSignsInput = Partial<Record<VitalSignField, number>> & {
  temperatureSite?: TemperatureSite;
  encounterId?: string;
};

export type VitalSignsResult =
  | { ok: true; input: VitalSignsInput }
  | { ok: false; errors: VitalSignsFormErrors };

export function emptyVitalSignsForm(): VitalSignsFormValues {
  return {
    systolicMmHg: '',
    diastolicMmHg: '',
    heartRateBpm: '',
    respiratoryRatePerMin: '',
    temperatureC: '',
    temperatureSite: '',
    oxygenSaturationPct: '',
    capillaryGlucoseMgDl: '',
    weightKg: '',
    heightCm: '',
    headCircumferenceCm: '',
    waistCm: '',
    painScale: '',
  };
}

// Digits with an optional decimal part, written with a comma or a point.
const NUMBER = /^\d+(?:[.,](\d+))?$/;

/** The number a field holds, or why it does not hold a valid one. */
function parseSign(
  text: string,
  { field, unit, min, max, decimals }: (typeof VITAL_SIGN_FIELDS)[number],
): { value: number } | { error: string } {
  const match = NUMBER.exec(text);
  if (!match) return { error: 'Ingresa un número.' };
  const written = match[1]?.length ?? 0;
  if (decimals === 0 && written > 0)
    return { error: 'Ingresa un número entero.' };
  if (written > decimals)
    return {
      error: `Usa como máximo ${decimals} ${decimals === 1 ? 'decimal' : 'decimales'}.`,
    };
  const value = Number(text.replace(',', '.'));
  if (value < min || value > max)
    return {
      error: `Debe estar entre ${min} y ${max}${field === 'painScale' ? '' : ` ${unit}`}.`,
    };
  return { value };
}

/** The head circumference is asked for until this age, in whole years. */
export const HEAD_CIRCUMFERENCE_UNTIL_YEARS = 3;

/** Whether the form asks for it; both days are YYYY-MM-DD. */
export function asksHeadCircumference(
  dateOfBirth: string,
  today: string,
): boolean {
  return isYoungerThan(dateOfBirth, HEAD_CIRCUMFERENCE_UNTIL_YEARS, today);
}

/**
 * The BMI of the weight and height being written, rounded as the API does with
 * the stored ones; null until both are valid. It is shown, never sent.
 */
export function calculatedBmi({
  weightKg,
  heightCm,
}: VitalSignsFormValues): number | null {
  const read = (field: VitalSignField, text: string) => {
    const spec = VITAL_SIGN_FIELDS.find((known) => known.field === field)!;
    const parsed = parseSign(text.trim(), spec);
    return 'value' in parsed ? parsed.value : null;
  };
  const weight = read('weightKg', weightKg);
  const height = read('heightCm', heightCm);
  if (weight === null || height === null) return null;
  const meters = height / 100;
  return Math.round((weight / (meters * meters)) * 10) / 10;
}

/**
 * The body that records a reading, checked the way the API does: each sign in
 * its range first, then the rules across fields (at least one sign, the blood
 * pressure pair, temperature with its site).
 */
export function vitalSignsInput(
  values: VitalSignsFormValues,
  encounterId?: string,
): VitalSignsResult {
  const errors: VitalSignsFormErrors = {};
  const input: VitalSignsInput = {};
  for (const spec of VITAL_SIGN_FIELDS) {
    const text = values[spec.field].trim();
    if (text === '') continue;
    const parsed = parseSign(text, spec);
    if ('error' in parsed) errors[spec.field] = parsed.error;
    else input[spec.field] = parsed.value;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  if (Object.keys(input).length === 0)
    errors.form = 'Ingresa al menos un signo vital.';
  const { systolicMmHg, diastolicMmHg, temperatureC } = input;
  if (systolicMmHg !== undefined && diastolicMmHg === undefined)
    errors.diastolicMmHg = 'Ingresa también la presión diastólica.';
  else if (systolicMmHg === undefined && diastolicMmHg !== undefined)
    errors.systolicMmHg = 'Ingresa también la presión sistólica.';
  else if (
    systolicMmHg !== undefined &&
    diastolicMmHg !== undefined &&
    systolicMmHg <= diastolicMmHg
  )
    errors.systolicMmHg = 'La sistólica debe ser mayor que la diastólica.';
  if (temperatureC !== undefined && values.temperatureSite === '')
    errors.temperatureSite = 'Elige dónde se tomó la temperatura.';
  else if (temperatureC === undefined && values.temperatureSite !== '')
    errors.temperatureC = 'Ingresa la temperatura.';
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  if (values.temperatureSite !== '')
    input.temperatureSite = values.temperatureSite;
  if (encounterId !== undefined) input.encounterId = encounterId;
  return { ok: true, input };
}

export const decimal = (value: number) => String(value).replace('.', ',');

/** The measured signs of a reading as short text with their units. */
export function readingSummary(
  reading: Pick<VitalSignsReading, VitalSignField | 'temperatureSite' | 'bmi'>,
): string[] {
  const parts: string[] = [];
  const add = (value: number | null, text: (value: number) => string) => {
    if (value !== null) parts.push(text(value));
  };
  if (reading.systolicMmHg !== null && reading.diastolicMmHg !== null)
    parts.push(`PA ${reading.systolicMmHg}/${reading.diastolicMmHg} mmHg`);
  add(reading.heartRateBpm, (v) => `FC ${v} lpm`);
  add(reading.respiratoryRatePerMin, (v) => `FR ${v} rpm`);
  add(reading.temperatureC, (v) => {
    const site = TEMPERATURE_SITES.find(
      (option) => option.value === reading.temperatureSite,
    );
    return `T° ${decimal(v)} °C${site ? ` (${site.label})` : ''}`;
  });
  add(reading.oxygenSaturationPct, (v) => `SatO₂ ${v} %`);
  add(reading.capillaryGlucoseMgDl, (v) => `HGT ${v} mg/dL`);
  add(reading.weightKg, (v) => `Peso ${decimal(v)} kg`);
  add(reading.heightCm, (v) => `Talla ${decimal(v)} cm`);
  add(
    reading.headCircumferenceCm,
    (v) => `Perímetro craneano ${decimal(v)} cm`,
  );
  add(reading.bmi, (v) => `IMC ${decimal(v)}`);
  add(reading.waistCm, (v) => `Cintura ${decimal(v)} cm`);
  // 0 is written: it says that the patient was asked and has no pain.
  add(reading.painScale, (v) => `Dolor ${v}/10`);
  return parts;
}

const ALERT_LABELS: Record<string, string> = {
  HIGH_BLOOD_PRESSURE: 'Presión alta',
  LOW_BLOOD_PRESSURE: 'Presión baja',
  TACHYCARDIA: 'Taquicardia',
  BRADYCARDIA: 'Bradicardia',
  TACHYPNEA: 'Taquipnea',
  BRADYPNEA: 'Bradipnea',
  FEVER: 'Fiebre',
  HYPOTHERMIA: 'Hipotermia',
  LOW_OXYGEN_SATURATION: 'Saturación baja',
  HYPOGLYCEMIA: 'Hipoglicemia',
  HYPERGLYCEMIA: 'Hiperglicemia',
};

/** The Spanish name of an alert; a code this UI does not know is shown as it came. */
export function alertLabel(code: string): string {
  return ALERT_LABELS[code] ?? code;
}

export const patientVitalSignsPath = (id: string, { page }: PageParams) => {
  const path = `${patientDetailPath(id)}/vital-signs`;
  return page === undefined ? path : `${path}?page=${page}`;
};

/** What to tell the user when recording a reading fails. */
export function saveVitalSignsFailureMessage(error: unknown): string {
  if (isPassiveRefusal(error)) return PASSIVE_REFUSAL_MESSAGE;
  if (error instanceof ApiError) {
    if (error.code === 'ENCOUNTER_COMPLETED')
      return 'El encuentro está completado: ya no admite signos vitales.';
    if (error.code === 'ENCOUNTER_NOT_FOUND')
      return 'No se encontró el encuentro.';
    if (error.code === 'PATIENT_NOT_FOUND')
      return 'No se encontró el paciente.';
    if (error.status === 400) return 'Revisa los valores e inténtalo de nuevo.';
  }
  if (error instanceof SubmissionUnconfirmedError)
    return 'No se pudo confirmar si la lectura quedó guardada. Revisa la lista antes de intentarlo de nuevo.';
  return 'No se pudieron guardar los signos vitales. Inténtalo de nuevo.';
}
