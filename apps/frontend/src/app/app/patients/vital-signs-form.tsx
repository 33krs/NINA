'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import {
  TEMPERATURE_SITES,
  VITAL_SIGN_FIELDS,
  asksHeadCircumference,
  calculatedBmi,
  decimal,
  emptyVitalSignsForm,
  saveVitalSignsFailureMessage,
  vitalSignsInput,
  type VitalSignField,
  type VitalSignsFormErrors,
  type VitalSignsFormValues,
  type VitalSignsInput,
  type VitalSignsReading,
} from '@/lib/vital-signs';

const SPECS = Object.fromEntries(
  VITAL_SIGN_FIELDS.map((spec) => [spec.field, spec]),
) as Record<VitalSignField, (typeof VITAL_SIGN_FIELDS)[number]>;

/** Every sign with a row of its own; both blood pressures share one. */
const SINGLE_SIGNS = VITAL_SIGN_FIELDS.filter(
  ({ field }) => field !== 'systolicMmHg' && field !== 'diastolicMmHg',
);

/**
 * Records one reading of vital signs, linked to an encounter when one is
 * given. A reading is never edited: a correction is a new one. Saving
 * refreshes the patient's readings. With `onDone` the form closes after a
 * save; without it (inside an encounter being edited, whose unsaved SOAP text
 * must survive) it empties itself and says the reading was saved.
 */
export function VitalSignsForm({
  patientId,
  dateOfBirth,
  encounterId,
  onDone,
}: Readonly<{
  patientId: string;
  /** YYYY-MM-DD: says which signs are asked for. */
  dateOfBirth: string;
  encounterId?: string;
  onDone?: () => void;
}>) {
  const queryClient = useQueryClient();
  const formId = useId();
  const [values, setValues] =
    useState<VitalSignsFormValues>(emptyVitalSignsForm);
  const [errors, setErrors] = useState<VitalSignsFormErrors>({});
  const [saved, setSaved] = useState(false);
  // Like the encounter form: a save can finish after this form is gone, and
  // only a form still on screen may close itself.
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const save = useMutation({
    mutationFn: (input: VitalSignsInput) =>
      getApiClient().post<VitalSignsReading>(
        `/patients/${encodeURIComponent(patientId)}/vital-signs`,
        input,
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.vitalSigns.all(patientId),
      }),
    onSuccess: () => {
      if (!onScreen.current) return;
      if (onDone) onDone();
      else {
        setValues(emptyVitalSignsForm());
        setSaved(true);
      }
    },
  });

  // One box, named for assistive technology by its own sign: two share a row.
  const box = (name: VitalSignField) => {
    const spec = SPECS[name];
    return (
      <input
        id={`${formId}-${name}`}
        name={name}
        aria-label={`${spec.label} (${spec.unit})`}
        inputMode={spec.decimals === 0 ? 'numeric' : 'decimal'}
        value={values[name]}
        disabled={save.isPending}
        aria-invalid={errors[name] ? true : undefined}
        aria-describedby={errors[name] ? `${formId}-${name}-error` : undefined}
        onChange={(event) => {
          setSaved(false);
          setValues({ ...values, [name]: event.target.value });
        }}
        className="w-20 rounded border px-2 py-1"
      />
    );
  };

  const row = (label: string, names: VitalSignField[], content: ReactNode) => (
    <div
      key={names[0]}
      className="grid grid-cols-[8rem_1fr] items-center gap-x-3 border-b py-2 sm:grid-cols-[14rem_1fr]"
    >
      <label htmlFor={`${formId}-${names[0]}`}>{label}</label>
      <div className="flex flex-wrap items-center gap-2">{content}</div>
      {names.map(
        (name) =>
          errors[name] && (
            <span
              key={name}
              id={`${formId}-${name}-error`}
              className="col-start-2 text-sm text-red-700"
            >
              {errors[name]}
            </span>
          ),
      )}
      {names.includes('temperatureC') && errors.temperatureSite && (
        <span
          id={`${formId}-temperatureSite-error`}
          className="col-start-2 text-sm text-red-700"
        >
          {errors.temperatureSite}
        </span>
      )}
    </div>
  );

  const signs = asksHeadCircumference(dateOfBirth, chileDay(new Date()))
    ? SINGLE_SIGNS
    : SINGLE_SIGNS.filter(({ field }) => field !== 'headCircumferenceCm');
  const bmi = calculatedBmi(values);
  // Follows the height, which completes what it is worked out from.
  const bmiRow = (
    <div
      key="bmi"
      className="grid grid-cols-[8rem_1fr] items-center gap-x-3 border-b py-2 sm:grid-cols-[14rem_1fr]"
    >
      <label htmlFor={`${formId}-bmi`}>IMC (calculado)</label>
      <output
        id={`${formId}-bmi`}
        htmlFor={`${formId}-weightKg ${formId}-heightCm`}
        className={bmi === null ? 'text-gray-600' : 'font-semibold'}
      >
        {bmi === null
          ? 'Se calcula con el peso y la talla.'
          : `${decimal(bmi)} kg/m²`}
      </output>
    </div>
  );

  const sites = (
    <select
      name="temperatureSite"
      aria-label="Sitio de la temperatura"
      value={values.temperatureSite}
      disabled={save.isPending}
      aria-invalid={errors.temperatureSite ? true : undefined}
      aria-describedby={
        errors.temperatureSite ? `${formId}-temperatureSite-error` : undefined
      }
      onChange={(event) => {
        setSaved(false);
        setValues({
          ...values,
          temperatureSite: event.target
            .value as VitalSignsFormValues['temperatureSite'],
        });
      }}
      className="rounded border px-2 py-1"
    >
      <option value="">Sitio de toma</option>
      {TEMPERATURE_SITES.map((site) => (
        <option key={site.value} value={site.value}>
          {site.label}
        </option>
      ))}
    </select>
  );

  return (
    <form
      noValidate
      aria-label="Signos vitales"
      className="mt-2 flex flex-col gap-3 rounded border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const result = vitalSignsInput(values, encounterId);
        setErrors(result.ok ? {} : result.errors);
        if (result.ok) save.mutate(result.input);
      }}
    >
      <h3 className="font-medium">Signos vitales</h3>
      <div className="max-w-xl">
        {row(
          'Presión arterial',
          ['systolicMmHg', 'diastolicMmHg'],
          <>
            {box('systolicMmHg')}
            <span aria-hidden="true">/</span>
            {box('diastolicMmHg')}
            <span>mmHg</span>
          </>,
        )}
        {signs.map(({ field, label, unit }) => {
          const sign = row(
            label,
            [field],
            <>
              {box(field)}
              <span>{unit}</span>
              {field === 'temperatureC' && sites}
            </>,
          );
          return field === 'heightCm' ? [sign, bmiRow] : sign;
        })}
      </div>
      {errors.form && (
        <p role="alert" className="text-red-700">
          {errors.form}
        </p>
      )}
      {saved && <p role="status">Signos vitales guardados.</p>}
      {save.isError && (
        <p role="alert" className="text-red-700">
          {saveVitalSignsFailureMessage(save.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={save.isPending} className="btn-primary">
          {save.isPending ? 'Guardando…' : 'Guardar signos vitales'}
        </button>
        {onDone && (
          <button
            type="button"
            disabled={save.isPending}
            onClick={onDone}
            className="btn-secondary"
          >
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}
