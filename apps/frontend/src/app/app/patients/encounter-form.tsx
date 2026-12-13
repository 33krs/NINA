'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { getApiClient } from '@/lib/api';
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
 * Registers an encounter from an appointment, or edits one that exists: the
 * status and the four SOAP sections. Saving refreshes the patient's history.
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
