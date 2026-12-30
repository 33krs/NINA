'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import { patientImmunizationsPath } from '@/lib/patient-record';
import { queryKeys } from '@/lib/query-keys';
import {
  assignVaccineInput,
  newVaccineForm,
  registerVaccineInput,
  vaccineAssignmentsPath,
  vaccineFormErrors,
  type VaccineFormErrors,
  type VaccineFormValues,
} from '@/lib/vaccines';
import { DateInput } from '../date-input';
import { VaccineSearch } from './vaccine-search';

/**
 * Adds a vaccine to the patient, chosen in the catalogue: registered with the
 * day it was given, or left pending to register later.
 */
export function VaccineForm({
  patientId,
  born,
  onDone,
}: Readonly<{
  patientId: string;
  /** The day of birth, YYYY-MM-DD: no dose is before it. */
  born: string;
  onDone: () => void;
}>) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState<VaccineFormValues>(newVaccineForm);
  const [errors, setErrors] = useState<VaccineFormErrors>({});
  // A save can finish after this form is gone, and only a form still on screen
  // may close itself.
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);
  const today = chileDay(new Date());
  const given = values.action === 'register';

  const save = useMutation({
    mutationFn: (form: VaccineFormValues) =>
      form.action === 'register'
        ? getApiClient().post<unknown>(
            patientImmunizationsPath(patientId, {}),
            registerVaccineInput(form),
          )
        : getApiClient().post<unknown>(
            vaccineAssignmentsPath(patientId),
            assignVaccineInput(form),
          ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.immunizations.all(patientId),
      }),
    onSuccess: () => {
      if (onScreen.current) onDone();
    },
  });

  return (
    <form
      noValidate
      aria-label="Agregar vacuna"
      onSubmit={(event) => {
        event.preventDefault();
        const found = vaccineFormErrors(values, { today, born });
        setErrors(found);
        if (Object.keys(found).length > 0) return;
        save.mutate(values);
      }}
      className="flex flex-col gap-3 rounded border p-3"
    >
      <fieldset className="flex flex-col gap-2">
        <legend>Vacuna</legend>
        {values.vaccine ? (
          <p>
            Elegida: <strong>{values.vaccine.name}</strong>
          </p>
        ) : (
          <p className="text-gray-600">Sin vacuna elegida.</p>
        )}
        <VaccineSearch
          disabled={save.isPending}
          onChoose={(vaccine) => setValues({ ...values, vaccine })}
        />
        {errors.vaccine && (
          <span role="alert" className="text-sm text-red-700">
            {errors.vaccine}
          </span>
        )}
      </fieldset>
      <fieldset className="flex flex-col items-start gap-1">
        <legend>Qué hacer</legend>
        {(
          [
            ['register', 'Registrar como administrada'],
            ['assign', 'Asignar para después'],
          ] as const
        ).map(([action, label]) => (
          <label key={action} className="flex gap-2">
            <input
              type="radio"
              name="vaccineAction"
              checked={values.action === action}
              disabled={save.isPending}
              onChange={() => setValues({ ...values, action })}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1">
        {given ? 'Fecha de administración' : 'Fecha prevista (opcional)'}
        <DateInput
          name="vaccineDate"
          value={values.date}
          max={given ? today : undefined}
          min={born}
          disabled={save.isPending}
          aria-invalid={errors.date ? true : undefined}
          onChange={(date) => setValues({ ...values, date })}
          className="rounded border px-3 py-2"
        />
        {errors.date && (
          <span role="alert" className="text-sm text-red-700">
            {errors.date}
          </span>
        )}
      </label>
      {save.isError && (
        <p role="alert" className="text-red-700">
          No se pudo guardar la vacuna. Revisa la lista antes de repetirlo.
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={save.isPending} className="btn-primary">
          {save.isPending ? 'Guardando…' : 'Guardar vacuna'}
        </button>
        <button
          type="button"
          disabled={save.isPending}
          onClick={onDone}
          className="btn-secondary"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}
