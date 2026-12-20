'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { getApiClient } from '@/lib/api';
import {
  DIAGNOSIS_SEARCH_MAX_LENGTH,
  MAX_ENCOUNTER_DIAGNOSES,
  addDiagnosis,
  diagnosesPath,
  diagnosisLabel,
  makePrincipal,
  removeDiagnosis,
  type Diagnosis,
  type EncounterDiagnosis,
} from '@/lib/diagnoses';
import {
  ENCOUNTER_STATUSES,
  createEncounterInput,
  encounterFormOf,
  encounterLockReason,
  newEncounterForm,
  saveEncounterFailureMessage,
  updateEncounterInput,
  type CreateEncounterInput,
  type EncounterFormErrors,
  type EncounterFormValues,
  type UpdateEncounterInput,
} from '@/lib/encounter-form';
import { encounterStatusLabel, type Encounter } from '@/lib/patient-record';
import { queryKeys } from '@/lib/query-keys';

type Target =
  | Readonly<{ appointmentId: string; encounter?: undefined }>
  | Readonly<{ encounter: Encounter; appointmentId?: undefined }>;

const SECTIONS = [
  ['soapSubjective', 'Subjetivo'],
  ['soapObjective', 'Objetivo'],
  ['soapAssessment', 'Evaluación'],
  ['soapPlan', 'Plan'],
] as const;

/**
 * The diagnoses of the encounter: the list chosen so far, with the principal
 * marked, and a search of the catalog to add more. Like the mother picker, the
 * search runs on the button or on Enter, which does not submit the form. The
 * first diagnosis added is the principal; when the principal is removed the user
 * marks another, as the app does not choose it.
 */
function DiagnosisPicker({
  value,
  error,
  disabled,
  onChange,
}: Readonly<{
  value: EncounterDiagnosis[];
  error?: string;
  disabled: boolean;
  onChange: (diagnoses: EncounterDiagnosis[]) => void;
}>) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState<string | null>(null);
  const found = useQuery({
    queryKey: queryKeys.diagnoses.search(search ?? ''),
    queryFn: () => getApiClient().get<Diagnosis[]>(diagnosesPath(search ?? '')),
    enabled: search !== null,
  });
  const full = value.length >= MAX_ENCOUNTER_DIAGNOSES;

  return (
    <fieldset
      className="flex flex-col gap-2"
      aria-describedby={error ? 'diagnoses-error' : undefined}
    >
      <legend>Diagnósticos</legend>
      {value.length === 0 ? (
        <p className="text-gray-600">Sin diagnósticos.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {value.map((diagnosis) => (
            <li
              key={diagnosis.code}
              className="flex flex-wrap items-center gap-3"
            >
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="principalDiagnosis"
                  value={diagnosis.code}
                  checked={diagnosis.isPrincipal}
                  disabled={disabled}
                  onChange={() =>
                    onChange(makePrincipal(value, diagnosis.code))
                  }
                />
                {diagnosisLabel(diagnosis)}
                {diagnosis.isPrincipal && ' (principal)'}
              </label>
              <button
                type="button"
                disabled={disabled}
                aria-label={`Quitar ${diagnosisLabel(diagnosis)}`}
                onClick={() => onChange(removeDiagnosis(value, diagnosis.code))}
                className="rounded border px-3 py-1 disabled:opacity-60"
              >
                Quitar
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-1 flex-col gap-1">
          Buscar diagnóstico por código o nombre
          <input
            type="search"
            name="diagnosisSearch"
            value={text}
            maxLength={DIAGNOSIS_SEARCH_MAX_LENGTH}
            disabled={disabled}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              // Enter searches here instead of submitting the whole form.
              if (event.key === 'Enter') {
                event.preventDefault();
                setSearch(text);
              }
            }}
            className="rounded border px-3 py-2"
          />
        </label>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setSearch(text)}
          className="rounded border px-3 py-2 disabled:opacity-60"
        >
          Buscar diagnóstico
        </button>
      </div>
      {full && (
        <p className="text-gray-600">
          Un encuentro admite hasta {MAX_ENCOUNTER_DIAGNOSES} diagnósticos.
        </p>
      )}
      {found.isError && (
        <p role="alert" className="text-red-700">
          No se pudo cargar el catálogo de diagnósticos.
        </p>
      )}
      {found.data &&
        (found.data.length === 0 ? (
          <p>No hay diagnósticos que coincidan con la búsqueda.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {found.data.map((diagnosis) => {
              const chosen = value.some(({ code }) => code === diagnosis.code);
              return (
                <li
                  key={diagnosis.code}
                  className="flex flex-wrap items-center gap-3"
                >
                  <span>{diagnosisLabel(diagnosis)}</span>
                  <button
                    type="button"
                    disabled={disabled || chosen || full}
                    aria-label={`Agregar ${diagnosisLabel(diagnosis)}`}
                    onClick={() => onChange(addDiagnosis(value, diagnosis))}
                    className="rounded border px-3 py-1 disabled:opacity-60"
                  >
                    {chosen ? 'Agregado' : 'Agregar'}
                  </button>
                </li>
              );
            })}
          </ul>
        ))}
      {error && (
        <span
          id="diagnoses-error"
          role="alert"
          className="text-sm text-red-700"
        >
          {error}
        </span>
      )}
    </fieldset>
  );
}

/**
 * Registers an encounter from an appointment, or edits one that exists: the
 * status, the four SOAP sections and the diagnoses. Saving refreshes the
 * patient's history.
 */
export function EncounterForm({
  patientId,
  onDone,
  ...target
}: Readonly<{ patientId: string; onDone: () => void } & Target>) {
  const queryClient = useQueryClient();
  // What the form was opened with: an edit sends only what differs from it.
  const [initial] = useState<EncounterFormValues>(() =>
    target.encounter ? encounterFormOf(target.encounter) : newEncounterForm(),
  );
  const [values, setValues] = useState<EncounterFormValues>(initial);
  const [errors, setErrors] = useState<EncounterFormErrors>({});
  // A save can finish after its form is gone: another appointment's form was
  // opened meanwhile, or this one was closed and opened again. The callbacks of
  // the mutation still run then, and closing would discard that other form, so
  // only a form that is still on screen may close itself.
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const save = useMutation({
    mutationFn: (input: CreateEncounterInput | UpdateEncounterInput) =>
      target.encounter
        ? getApiClient().patch<Encounter>(
            `/encounters/${encodeURIComponent(target.encounter.id)}`,
            input,
          )
        : getApiClient().post<Encounter>('/encounters', input),
    // A failure can mean the history is stale (the encounter was completed
    // meanwhile), so it is read again either way. The appointments too: one that
    // now has an encounter must stop offering another.
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.encounters.all(patientId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.appointments.ofPatient(patientId),
        }),
      ]),
    onSuccess: () => {
      if (onScreen.current) onDone();
    },
  });

  // The encounter can be completed elsewhere (another tab) while this form is
  // open. The history is read again on focus and after a refused save, and then
  // the form stops offering a save the API would refuse. It keeps the text.
  const lockReason = target.encounter
    ? encounterLockReason(target.encounter)
    : null;
  const disabled = save.isPending || lockReason !== null;

  return (
    <form
      noValidate
      className="mt-2 flex flex-col gap-3 rounded border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        const result = target.encounter
          ? updateEncounterInput(values, initial)
          : createEncounterInput(target.appointmentId, values);
        setErrors(result.ok ? {} : result.errors);
        if (!result.ok) return;
        // Nothing changed, so there is nothing to save: the form just closes.
        if (target.encounter && Object.keys(result.input).length === 0)
          onDone();
        else save.mutate(result.input);
      }}
    >
      <label className="flex flex-col gap-1">
        Estado
        <select
          name="status"
          value={values.status}
          disabled={disabled}
          onChange={(event) =>
            setValues({
              ...values,
              status: event.target.value as EncounterFormValues['status'],
            })
          }
          className="rounded border px-3 py-2"
        >
          {ENCOUNTER_STATUSES.map((status) => (
            <option key={status} value={status}>
              {encounterStatusLabel(status)}
            </option>
          ))}
        </select>
        {errors.status && (
          <span className="text-sm text-red-700">{errors.status}</span>
        )}
      </label>
      {SECTIONS.map(([field, label]) => (
        <label key={field} className="flex flex-col gap-1">
          {label}
          <textarea
            name={field}
            rows={3}
            value={values[field]}
            disabled={disabled}
            onChange={(event) =>
              setValues({ ...values, [field]: event.target.value })
            }
            className="rounded border px-3 py-2"
          />
        </label>
      ))}
      <DiagnosisPicker
        value={values.diagnoses}
        error={errors.diagnoses}
        disabled={disabled}
        onChange={(diagnoses) => setValues({ ...values, diagnoses })}
      />
      {errors.appointmentId && (
        <p role="alert" className="text-red-700">
          {errors.appointmentId}
        </p>
      )}
      {lockReason ? (
        <p role="alert" className="text-red-700">
          {lockReason}
        </p>
      ) : (
        save.isError && (
          <p role="alert" className="text-red-700">
            {saveEncounterFailureMessage(save.error)}
          </p>
        )
      )}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={disabled}
          className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-60"
        >
          {save.isPending ? 'Guardando…' : 'Guardar encuentro'}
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
