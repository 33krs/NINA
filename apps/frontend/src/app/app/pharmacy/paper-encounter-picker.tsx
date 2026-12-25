'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { getApiClient } from '@/lib/api';
import { diagnosisLabel, type Diagnosis } from '@/lib/diagnoses';
import {
  formatDateTime,
  pageParams,
  patientEncountersPath,
  type Encounter,
} from '@/lib/patient-record';
import { pageSummary } from '@/lib/patients';
import { queryKeys } from '@/lib/query-keys';
import { Pager } from '../patients/pager';
import { LoadError } from './load-error';

/** An encounter as it is offered: when it was and what for. */
export interface EncounterOption {
  id: string;
  label: string;
}

export const encounterOption = (
  id: string,
  date: string,
  diagnosis: Diagnosis | null | undefined,
): EncounterOption => ({
  id,
  label: `${formatDateTime(date)} · ${diagnosis ? diagnosisLabel(diagnosis) : 'sin diagnóstico'}`,
});

/** The encounters of the patient, newest first, a page at a time. */
export function EncounterPicker({
  patientId,
  chosen,
  disabled,
  onChoose,
}: Readonly<{
  patientId: string;
  chosen: EncounterOption | null;
  disabled: boolean;
  onChoose: (encounter: EncounterOption | null) => void;
}>) {
  const [page, setPage] = useState(1);
  const params = pageParams(page);
  const encounters = useQuery({
    queryKey: queryKeys.encounters.forPatient(patientId, params),
    queryFn: () =>
      getApiClient().getPage<Encounter>(
        patientEncountersPath(patientId, params),
      ),
    placeholderData: keepPreviousData,
  });
  const shown = encounters.data;
  const options = (shown?.items ?? []).map(({ id, date, diagnoses }) =>
    encounterOption(id, date, diagnoses[0]),
  );
  // The chosen one stays offered on the pages that do not hold it.
  if (chosen && !options.some(({ id }) => id === chosen.id))
    options.unshift(chosen);

  return (
    // Sized by the fieldset, so a long label does not stretch a narrow screen.
    <div className="flex w-full min-w-0 flex-col items-start gap-2">
      <label className="flex w-full min-w-0 flex-col gap-1">
        Atención de origen
        <select
          name="paper-encounter"
          value={chosen?.id ?? ''}
          disabled={disabled}
          onChange={(event) =>
            onChoose(
              options.find(({ id }) => id === event.target.value) ?? null,
            )
          }
          className="w-full rounded border px-2 py-1"
        >
          <option value="">Elige una atención</option>
          {options.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {encounters.isError && (
        <LoadError
          message="No se pudieron cargar las atenciones."
          onRetry={() => void encounters.refetch()}
        />
      )}
      {shown?.meta.total === 0 && <p>El paciente no tiene atenciones.</p>}
      {shown && shown.meta.total > shown.items.length && (
        <Pager
          summary={pageSummary(shown.meta, shown.items.length)}
          onPage={setPage}
        />
      )}
    </div>
  );
}
