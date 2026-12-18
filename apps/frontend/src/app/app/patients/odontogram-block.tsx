'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { getApiClient } from '@/lib/api';
import {
  TOOTH_STATES,
  isOdontogramMissing,
  isVersionConflict,
  odontogramPath,
  readTeethStates,
  sameStates,
  saveFailureMessage,
  saveInput,
  setToothState,
  stateLabel,
  toothName,
  type Odontogram,
  type OdontogramRevision,
  type TeethStates,
  type ToothState,
} from '@/lib/odontogram';
import { formatDateTime } from '@/lib/patient-record';
import { PASSIVE_PATIENT_NOTICE } from '@/lib/patient-status';
import { queryKeys } from '@/lib/query-keys';
import { OdontogramChart } from './odontogram-chart';
import { OdontogramHistory } from './odontogram-history';

/** The edits not saved yet, and the version they started from. */
interface Draft {
  base: number;
  states: TeethStates;
}

/**
 * The odontogram of one patient: the chart, its edition and its version history.
 * A save names the version it started from, so a chart someone else saved in
 * the meantime is refused by the API instead of being replaced. A passive
 * patient's chart is read-only: its history can still be browsed.
 */
export function OdontogramBlock({
  patientId,
  readOnly = false,
}: Readonly<{ patientId: string; readOnly?: boolean }>) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [viewing, setViewing] = useState<OdontogramRevision | null>(null);

  const currentKey = queryKeys.odontogram.current(patientId);
  const current = useQuery({
    queryKey: currentKey,
    // Nothing saved yet is a state of its own (null), not a failure.
    queryFn: async () => {
      try {
        return await getApiClient().get<Odontogram>(odontogramPath(patientId));
      } catch (error) {
        if (isOdontogramMissing(error)) return null;
        throw error;
      }
    },
  });

  const save = useMutation({
    mutationFn: (edit: Draft) =>
      getApiClient().put<Odontogram>(
        odontogramPath(patientId),
        saveInput(edit.states, edit.base),
      ),
    onSuccess: (odontogram) => {
      queryClient.setQueryData(currentKey, odontogram);
      setDraft(null);
    },
    // A refused save means the chart is stale: drop the edits, read the newer one.
    onError: (error) => {
      if (isVersionConflict(error)) setDraft(null);
    },
    // The key also covers the history, which gains a version.
    onSettled: () => queryClient.invalidateQueries({ queryKey: currentKey }),
  });

  if (current.isPending)
    return (
      <Section>
        <p>Cargando odontograma…</p>
      </Section>
    );
  if (current.isError)
    return (
      <Section>
        <div role="alert" className="flex flex-col items-start gap-2">
          <p className="text-red-700">No se pudo cargar el odontograma.</p>
          <button
            type="button"
            onClick={() => void current.refetch()}
            className="rounded border px-3 py-2"
          >
            Reintentar
          </button>
        </div>
      </Section>
    );

  const odontogram = current.data;
  const version = odontogram?.version ?? 0;
  const stored = readTeethStates(odontogram ? odontogram.teethStates : {});
  // Edits happen on the current version of a patient that takes records.
  const editable = !readOnly && !viewing;
  const shown = viewing
    ? readTeethStates(viewing.teethStates)
    : {
        recognized: stored.recognized,
        states: (!readOnly && draft?.states) || stored.states,
      };
  const dirty = draft !== null && !sameStates(draft.states, stored.states);

  const choose = (code: string, state: ToothState | null) => {
    setDraft({
      base: draft?.base ?? version,
      states: setToothState(draft?.states ?? stored.states, code, state),
    });
    save.reset();
  };

  return (
    <Section>
      <p>
        {odontogram
          ? `Versión ${version} · guardada el ${formatDateTime(odontogram.updatedAt)}`
          : 'Sin odontograma guardado.'}
      </p>

      {viewing && (
        <div className="flex flex-wrap items-center gap-3 rounded border p-3">
          <p>Estás viendo la versión {viewing.version} (solo lectura).</p>
          <button
            type="button"
            onClick={() => setViewing(null)}
            className="rounded border px-3 py-1"
          >
            Volver a la versión actual
          </button>
        </div>
      )}
      {!shown.recognized && (
        <p role="status" className="text-amber-800">
          {viewing
            ? 'Esta versión tiene datos que esta pantalla no reconoce.'
            : 'Los datos guardados no tienen el formato de este odontograma. Si guardas, se reemplazan; la versión anterior queda en el historial.'}
        </p>
      )}

      {readOnly && !viewing && <p role="note">{PASSIVE_PATIENT_NOTICE}</p>}

      <OdontogramChart
        states={shown.states}
        selected={editable ? selected : null}
        onSelect={editable ? setSelected : undefined}
      />

      {editable && selected && (
        <fieldset className="flex flex-wrap items-center gap-4 rounded border p-3">
          <legend className="px-1">{toothName(selected)}</legend>
          {[null, ...TOOTH_STATES].map((option) => (
            <label
              key={option ?? 'healthy'}
              className="flex items-center gap-1"
            >
              <input
                type="radio"
                name="toothState"
                value={option ?? 'healthy'}
                checked={(shown.states[selected] ?? null) === option}
                onChange={() => choose(selected, option)}
              />
              {stateLabel(option)}
            </label>
          ))}
        </fieldset>
      )}
      {editable && !selected && (
        <p className="text-gray-600">
          Selecciona una pieza para cambiar su estado.
        </p>
      )}

      {save.isError && (
        <p role="alert" className="text-red-700">
          {saveFailureMessage(save.error)}
        </p>
      )}
      {save.isSuccess && (
        <p role="status">Odontograma guardado (versión {save.data.version}).</p>
      )}

      {editable && (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!dirty || save.isPending}
            onClick={() => draft && save.mutate(draft)}
            className="rounded bg-black px-3 py-2 text-white disabled:opacity-60"
          >
            {save.isPending ? 'Guardando…' : 'Guardar odontograma'}
          </button>
          <button
            type="button"
            disabled={!dirty || save.isPending}
            onClick={() => {
              setDraft(null);
              save.reset();
            }}
            className="rounded border px-3 py-2 disabled:opacity-60"
          >
            Descartar cambios
          </button>
        </div>
      )}

      <OdontogramHistory
        patientId={patientId}
        currentVersion={version}
        viewing={viewing?.version ?? null}
        onView={setViewing}
      />
    </Section>
  );
}

function Section({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-medium">Odontograma</h2>
      {children}
    </section>
  );
}
