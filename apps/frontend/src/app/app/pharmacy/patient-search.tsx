'use client';

import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { getApiClient } from '@/lib/api';
import {
  patientIdentification,
  patientListParams,
  patientsPath,
  type Patient,
} from '@/lib/patients';
import type { PatientListStatus } from '@/lib/patient-status';
import { queryKeys } from '@/lib/query-keys';

/** Finds a patient by name or RUT. */
export function PatientSearch({
  status,
  onChoose,
}: Readonly<{
  status: PatientListStatus;
  onChoose: (patient: { id: string; name: string }) => void;
}>) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState<string | null>(null);
  const params = patientListParams(search ?? '', 1, status);
  const found = useQuery({
    queryKey: queryKeys.patients.list(params),
    queryFn: () => getApiClient().getPage<Patient>(patientsPath(params)),
    enabled: search !== null,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSearch(text.trim() || null);
  };

  return (
    <div className="flex flex-col gap-1">
      <form onSubmit={submit} className="flex items-end gap-2">
        <label className="flex flex-col gap-1">
          Paciente (nombre o RUT)
          <input
            name="filterPatient"
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="rounded border px-2 py-1"
          />
        </label>
        <button type="submit" className="rounded border px-3 py-1">
          Buscar paciente
        </button>
      </form>
      {search !== null && found.isError && (
        <p role="alert" className="text-red-700">
          No se pudieron buscar pacientes.
        </p>
      )}
      {search !== null && found.data?.items.length === 0 && (
        <p>No se encontraron pacientes.</p>
      )}
      {search !== null && !!found.data?.items.length && (
        <ul className="flex flex-col gap-1">
          {found.data.items.map((patient) => {
            const name = `${patient.lastName}, ${patient.firstName}`;
            return (
              <li key={patient.id}>
                <button
                  type="button"
                  onClick={() => onChoose({ id: patient.id, name })}
                  className="underline"
                >
                  {name} · {patientIdentification(patient)}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
