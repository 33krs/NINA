'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { getApiClient } from '@/lib/api';
import { queryKeys } from '@/lib/query-keys';
import {
  TEMPERATURE_SITES,
  VITAL_SIGN_FIELDS,
  emptyVitalSignsForm,
  saveVitalSignsFailureMessage,
  vitalSignsInput,
  type VitalSignsFormErrors,
  type VitalSignsFormValues,
  type VitalSignsInput,
  type VitalSignsReading,
} from '@/lib/vital-signs';

/**
 * Records one reading of vital signs, linked to an encounter when one is
 * given. A reading is never edited: a correction is a new one. Saving
 * refreshes the patient's readings. With `onDone` the form closes after a
 * save; without it (inside an encounter being edited, whose unsaved SOAP text
 * must survive) it empties itself and says the reading was saved.
 */
export function VitalSignsForm({
  patientId,
  encounterId,
  onDone,
}: Readonly<{ patientId: string; encounterId?: string; onDone?: () => void }>) {
  const queryClient = useQueryClient();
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

  const field = (name: (typeof VITAL_SIGN_FIELDS)[number]) => (
    <label key={name.field} className="flex flex-col gap-1">
      {name.label} ({name.unit})
      <input
        name={name.field}
        inputMode={name.decimals === 0 ? 'numeric' : 'decimal'}
        value={values[name.field]}
        disabled={save.isPending}
        aria-invalid={errors[name.field] ? true : undefined}
        onChange={(event) => {
          setSaved(false);
          setValues({ ...values, [name.field]: event.target.value });
        }}
        className="rounded border px-3 py-2"
      />
      {errors[name.field] && (
        <span className="text-sm text-red-700">{errors[name.field]}</span>
      )}
    </label>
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
      <div className="grid gap-3 sm:grid-cols-2">
        {VITAL_SIGN_FIELDS.map(field)}
        <label className="flex flex-col gap-1">
          Sitio de la temperatura
          <select
            name="temperatureSite"
            value={values.temperatureSite}
            disabled={save.isPending}
            aria-invalid={errors.temperatureSite ? true : undefined}
            onChange={(event) =>
              setValues({
                ...values,
                temperatureSite: event.target
                  .value as VitalSignsFormValues['temperatureSite'],
              })
            }
            className="rounded border px-3 py-2"
          >
            <option value="">Sin temperatura</option>
            {TEMPERATURE_SITES.map((site) => (
              <option key={site.value} value={site.value}>
                {site.label}
              </option>
            ))}
          </select>
          {errors.temperatureSite && (
            <span className="text-sm text-red-700">
              {errors.temperatureSite}
            </span>
          )}
        </label>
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
        <button
          type="submit"
          disabled={save.isPending}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {save.isPending ? 'Guardando…' : 'Guardar signos vitales'}
        </button>
        {onDone && (
          <button
            type="button"
            disabled={save.isPending}
            onClick={onDone}
            className="rounded border px-3 py-2 disabled:opacity-60"
          >
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}
