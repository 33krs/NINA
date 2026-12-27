'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  BACKGROUND_FIELDS,
  backgroundForm,
  familyHistoryLabel,
  patientBackgroundPath,
  saveBackgroundFailureMessage,
  validateBackground,
  type BackgroundInput,
  type FamilyHistoryErrors,
  type PatientBackground,
} from '@/lib/patient-background';
import { formatDateTime } from '@/lib/patient-record';
import { queryKeys } from '@/lib/query-keys';
import { BackgroundFields } from './background-fields';

/**
 * The background everyone who attends the patient shares: read here, and edited
 * as a whole. A passive patient's is read-only.
 */
export function BackgroundBlock({
  patientId,
  passive,
}: Readonly<{ patientId: string; passive: boolean }>) {
  const [editing, setEditing] = useState<PatientBackground | null>(null);
  const background = useQuery({
    queryKey: queryKeys.background(patientId),
    queryFn: () =>
      getApiClient().get<PatientBackground>(patientBackgroundPath(patientId)),
  });
  if (background.isPending) return <p>Cargando…</p>;
  if (!background.data)
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-red-700">No se pudieron cargar los antecedentes.</p>
        <button
          type="button"
          onClick={() => void background.refetch()}
          className="btn-secondary"
        >
          Reintentar
        </button>
      </div>
    );
  if (editing && !passive)
    return (
      <BackgroundForm
        patientId={patientId}
        background={editing}
        onDone={() => setEditing(null)}
      />
    );

  const { data } = background;
  return (
    <div className="flex flex-col items-start gap-3">
      <dl className="grid w-full grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,14rem)_1fr]">
        {BACKGROUND_FIELDS.map(({ name, label }) => (
          <div key={name} className="sm:contents">
            <dt className="text-gray-600">{label}</dt>
            <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
              {data[name] ?? 'Sin registrar'}
            </dd>
          </div>
        ))}
        <div className="sm:contents">
          <dt className="text-gray-600">Antecedentes familiares</dt>
          <dd className="[overflow-wrap:anywhere]">
            {data.familyHistory.length === 0
              ? 'Sin registrar'
              : data.familyHistory.map(familyHistoryLabel).join(' · ')}
          </dd>
        </div>
      </dl>
      {data.updatedAt && data.updatedBy && (
        <p className="text-sm text-gray-600">
          Última edición: {data.updatedBy.username},{' '}
          {formatDateTime(data.updatedAt)}
        </p>
      )}
      {!passive && (
        <button
          type="button"
          onClick={() => setEditing(data)}
          className="btn-secondary px-3 py-1"
        >
          Editar antecedentes
        </button>
      )}
    </div>
  );
}

function BackgroundForm({
  patientId,
  background,
  onDone,
}: Readonly<{
  patientId: string;
  /** As it was read when the edit started: its version travels with the save. */
  background: PatientBackground;
  onDone: () => void;
}>) {
  const queryClient = useQueryClient();
  const [values, setValues] = useState(() => backgroundForm(background));
  const [errors, setErrors] = useState<FamilyHistoryErrors>({});
  const save = useMutation({
    mutationFn: (input: BackgroundInput) =>
      getApiClient().put<PatientBackground>(patientBackgroundPath(patientId), {
        ...input,
        version: background.version,
      }),
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKeys.background(patientId), saved);
      onDone();
    },
    // Refused or unconfirmed: what is stored now is read again behind the form.
    onError: () =>
      void queryClient.invalidateQueries({
        queryKey: queryKeys.background(patientId),
      }),
  });
  return (
    <form
      noValidate
      aria-label="Editar antecedentes"
      onSubmit={(event) => {
        event.preventDefault();
        const result = validateBackground(values);
        setErrors(result.ok ? {} : result.errors);
        if (result.ok) save.mutate(result.input);
      }}
      className="flex flex-col gap-4"
    >
      <BackgroundFields
        values={values}
        errors={errors}
        disabled={save.isPending}
        onChange={(next) => {
          setValues(next);
          setErrors({});
        }}
      />
      {save.isError && (
        <p role="alert" className="text-red-700">
          {saveBackgroundFailureMessage(save.error)}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={save.isPending} className="btn-primary">
          {save.isPending ? 'Guardando…' : 'Guardar antecedentes'}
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
