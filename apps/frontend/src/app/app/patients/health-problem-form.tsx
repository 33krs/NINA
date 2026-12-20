'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import { diagnosisLabel } from '@/lib/diagnoses';
import {
  createHealthProblemInput,
  healthProblemFormErrors,
  newHealthProblemForm,
  patientHealthProblemsPath,
  saveHealthProblemFailureMessage,
  type HealthProblem,
  type HealthProblemFormErrors,
  type HealthProblemFormValues,
} from '@/lib/health-problems';
import { queryKeys } from '@/lib/query-keys';
import { DiagnosisSearch } from './diagnosis-search';

/**
 * Adds a health problem to the patient: the diagnosis is chosen from the
 * catalog and the start day is optional (the API uses today). A problem is
 * never edited: it is resolved, and a mistake is resolved and added again.
 * Saving refreshes the patient's problems.
 */
export function HealthProblemForm({
  patientId,
  born,
  onDone,
}: Readonly<{
  patientId: string;
  /** The day of birth, YYYY-MM-DD: a problem does not start before it. */
  born?: string;
  onDone: () => void;
}>) {
  const queryClient = useQueryClient();
  const [values, setValues] =
    useState<HealthProblemFormValues>(newHealthProblemForm);
  const [errors, setErrors] = useState<HealthProblemFormErrors>({});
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

  const save = useMutation({
    mutationFn: (input: { code: string; startedOn?: string }) =>
      getApiClient().post<HealthProblem>(
        patientHealthProblemsPath(patientId, {}),
        input,
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.healthProblems.all(patientId),
      }),
    onSuccess: () => {
      if (onScreen.current) onDone();
    },
  });

  return (
    <form
      noValidate
      aria-label="Agregar problema de salud"
      onSubmit={(event) => {
        event.preventDefault();
        const found = healthProblemFormErrors(values, { today, born });
        setErrors(found);
        if (Object.keys(found).length > 0) return;
        save.mutate(createHealthProblemInput(values));
      }}
      className="flex flex-col gap-3 rounded border p-3"
    >
      <fieldset className="flex flex-col gap-2">
        <legend>Diagnóstico del problema</legend>
        {values.diagnosis ? (
          <p>
            Elegido: <strong>{diagnosisLabel(values.diagnosis)}</strong>
          </p>
        ) : (
          <p className="text-gray-600">Sin diagnóstico elegido.</p>
        )}
        <DiagnosisSearch
          disabled={save.isPending}
          chooseLabel="Elegir"
          chosenLabel="Elegido"
          isChosen={({ code }) => values.diagnosis?.code === code}
          onChoose={(diagnosis) => setValues({ ...values, diagnosis })}
        />
        {errors.diagnosis && (
          <span role="alert" className="text-sm text-red-700">
            {errors.diagnosis}
          </span>
        )}
      </fieldset>
      <label className="flex flex-col gap-1">
        Fecha de inicio (opcional, por defecto hoy)
        <input
          type="date"
          name="startedOn"
          value={values.startedOn}
          max={today}
          min={born}
          disabled={save.isPending}
          aria-invalid={errors.startedOn ? true : undefined}
          onChange={(event) =>
            setValues({ ...values, startedOn: event.target.value })
          }
          className="rounded border px-3 py-2"
        />
        {errors.startedOn && (
          <span role="alert" className="text-sm text-red-700">
            {errors.startedOn}
          </span>
        )}
      </label>
      {save.isError && (
        <p role="alert" className="text-red-700">
          {saveHealthProblemFailureMessage(save.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={save.isPending}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {save.isPending ? 'Guardando…' : 'Agregar problema'}
        </button>
        <button
          type="button"
          disabled={save.isPending}
          onClick={onDone}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}
