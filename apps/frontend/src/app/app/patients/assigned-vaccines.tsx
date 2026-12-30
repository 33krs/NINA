'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { chileDay } from '@/lib/agenda';
import { getApiClient } from '@/lib/api';
import { patientImmunizationsPath } from '@/lib/patient-record';
import { queryKeys } from '@/lib/query-keys';
import {
  doseDayError,
  plannedLabel,
  vaccineAssignmentPath,
  vaccineAssignmentsPath,
  type AssignedVaccine,
} from '@/lib/vaccines';
import { DateInput } from '../date-input';

/** The vaccines still to be given to the patient; nothing shows without any. */
export function AssignedVaccines({
  patientId,
  born,
  passive,
}: Readonly<{ patientId: string; born: string; passive: boolean }>) {
  const assigned = useQuery({
    queryKey: queryKeys.immunizations.assigned(patientId),
    queryFn: () =>
      getApiClient().get<AssignedVaccine[]>(vaccineAssignmentsPath(patientId)),
  });

  if (assigned.isError && !assigned.data)
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-red-700">
          No se pudieron cargar las vacunas pendientes.
        </p>
        <button
          type="button"
          onClick={() => void assigned.refetch()}
          className="btn-secondary"
        >
          Reintentar
        </button>
      </div>
    );
  if (!assigned.data?.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <h3 className="font-medium">Vacunas pendientes</h3>
      <ul
        aria-label="Vacunas pendientes"
        className="flex flex-col divide-y rounded border"
      >
        {assigned.data.map((vaccine) => (
          <Pending
            key={vaccine.id}
            vaccine={vaccine}
            patientId={patientId}
            born={born}
            passive={passive}
          />
        ))}
      </ul>
    </div>
  );
}

function Pending({
  vaccine,
  patientId,
  born,
  passive,
}: Readonly<{
  vaccine: AssignedVaccine;
  patientId: string;
  born: string;
  passive: boolean;
}>) {
  const queryClient = useQueryClient();
  const [recording, setRecording] = useState(false);
  const [date, setDate] = useState('');
  const [error, setError] = useState<string>();
  const today = chileDay(new Date());
  const settled = () =>
    queryClient.invalidateQueries({
      queryKey: queryKeys.immunizations.all(patientId),
    });
  const record = useMutation({
    mutationFn: (dateAdministered: string) =>
      getApiClient().post<unknown>(patientImmunizationsPath(patientId, {}), {
        vaccineCode: vaccine.vaccineCode,
        dateAdministered,
        assignmentId: vaccine.id,
      }),
    onSettled: settled,
  });
  const remove = useMutation({
    mutationFn: () =>
      getApiClient().delete<unknown>(
        vaccineAssignmentPath(patientId, vaccine.id),
      ),
    onSettled: settled,
  });
  const busy = record.isPending || remove.isPending;
  const name = vaccine.vaccineName;

  return (
    <li className="flex flex-col gap-2 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span>
          {name}
          <span className="text-gray-600">
            {' '}
            · {plannedLabel(vaccine.plannedOn)}
          </span>
        </span>
        {!passive && (
          <span className="flex gap-2">
            <button
              type="button"
              aria-label={`Registrar ${name}`}
              aria-expanded={recording}
              disabled={busy}
              onClick={() => setRecording(!recording)}
              className="btn-secondary px-3 py-1"
            >
              Registrar
            </button>
            <button
              type="button"
              aria-label={`Quitar ${name}`}
              disabled={busy}
              onClick={() => remove.mutate()}
              className="btn-secondary px-3 py-1"
            >
              Quitar
            </button>
          </span>
        )}
      </div>
      {!passive && recording && (
        <form
          noValidate
          aria-label={`Registrar ${name}`}
          onSubmit={(event) => {
            event.preventDefault();
            const wrong = doseDayError(date, { today, born });
            setError(wrong);
            if (!wrong) record.mutate(date);
          }}
          className="flex flex-wrap items-end gap-2"
        >
          <label className="flex flex-col gap-1">
            Fecha de administración
            <DateInput
              name="assignedVaccineDate"
              value={date}
              max={today}
              min={born}
              disabled={busy}
              aria-invalid={error ? true : undefined}
              onChange={setDate}
              className="rounded border px-3 py-2"
            />
          </label>
          <button type="submit" disabled={busy} className="btn-primary">
            {record.isPending ? 'Guardando…' : 'Guardar dosis'}
          </button>
          {error && (
            <span role="alert" className="w-full text-sm text-red-700">
              {error}
            </span>
          )}
        </form>
      )}
      {(record.isError || remove.isError) && (
        <p role="alert" className="text-red-700">
          No se pudo guardar el cambio. Revisa la lista antes de repetirlo.
        </p>
      )}
    </li>
  );
}
